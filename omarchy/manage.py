#!/usr/bin/env python3
"""Install/remove only ALFC-owned module files, leaving shell.json to the user."""

import argparse
import ctypes
import errno
import json
import os
from pathlib import Path
import secrets
import shutil
import sys
import tempfile


IDENTITY = "org.thatmarko.alfc.omarchy.v1\n"
FILES = ("Widget.qml", "Backend.qml", "Protocol.js")
MARKER = ".alfc-owned"


def destination():
    config = Path(os.environ.get("XDG_CONFIG_HOME") or Path.home() / ".config")
    if not config.is_absolute():
        raise ValueError("XDG_CONFIG_HOME must be an absolute path")
    return config / "omarchy" / "bar" / "modules" / "alfc"


def check_owned(target):
    if target.is_symlink():
        raise ValueError(f"Refusing symlink module directory: {target}")
    if not target.exists():
        return False
    marker = target / MARKER
    if not target.is_dir() or marker.is_symlink() or not marker.is_file():
        raise ValueError(f"Refusing unowned module directory: {target}")
    if marker.read_text() != IDENTITY:
        raise ValueError(f"Unrecognized module ownership: {target}")
    for name in FILES:
        entry = target / name
        if entry.is_symlink() or (entry.exists() and not entry.is_file()):
            raise ValueError(f"Refusing non-regular owned file: {entry}")
    return True


RENAME_EXCHANGE = 2
AT_FDCWD = -100


def _exchange_directories(left, right):
    """Atomically swap two directory entries with Linux renameat2 when available."""
    if sys.platform != "linux":
        return False
    try:
        libc = ctypes.CDLL(None, use_errno=True)
        renameat2 = libc.renameat2
    except (AttributeError, OSError):
        return False
    renameat2.argtypes = [
        ctypes.c_int,
        ctypes.c_char_p,
        ctypes.c_int,
        ctypes.c_char_p,
        ctypes.c_uint,
    ]
    renameat2.restype = ctypes.c_int
    if renameat2(
        AT_FDCWD,
        os.fsencode(left),
        AT_FDCWD,
        os.fsencode(right),
        RENAME_EXCHANGE,
    ) == 0:
        return True
    code = ctypes.get_errno()
    if code in (errno.ENOSYS, errno.EINVAL, errno.EXDEV, errno.EPERM, errno.EACCES):
        return False
    raise OSError(code, os.strerror(code), str(left), None, str(right))


def _copy_unrelated_entries(target, staged):
    for entry in target.iterdir():
        if entry.name in FILES or entry.name == MARKER:
            continue
        destination = staged / entry.name
        if entry.is_symlink():
            destination.symlink_to(os.readlink(entry))
        elif entry.is_dir():
            shutil.copytree(entry, destination, symlinks=True)
        else:
            shutil.copy2(entry, destination)


def _swap_directories(staged, target):
    """Replace target with staged and return the old tree's path for cleanup."""
    if _exchange_directories(staged, target):
        return staged
    backup = target.parent / f".{target.name}.previous-{secrets.token_hex(8)}"
    target.rename(backup)
    try:
        staged.rename(target)
    except BaseException:
        backup.rename(target)
        raise
    return backup


def _remove_tree(path, description):
    if path is None:
        return
    try:
        if path.is_symlink() or not path.is_dir():
            path.unlink(missing_ok=True)
        else:
            shutil.rmtree(path)
    except OSError as error:
        print(
            f"ALFC module: warning: could not remove {description} at {path}: {error}",
            file=sys.stderr,
        )


def install(target, source):
    inputs = {name: source / "module" / name for name in FILES[:2]}
    inputs["Protocol.js"] = source.parent / "plasmoid/package/contents/ui/Protocol.js"
    for entry in inputs.values():
        if not entry.is_file():
            raise ValueError(f"Missing installable resource: {entry}")
    check_owned(target)
    target.parent.mkdir(parents=True, exist_ok=True)
    # Stage in the destination filesystem. No command interpolation, elevated
    # process, shell config edit, or desktop restart is needed.
    staged = Path(tempfile.mkdtemp(prefix=".alfc-stage-", dir=target.parent))
    cleanup_path = staged
    try:
        for name, entry in inputs.items():
            shutil.copyfile(entry, staged / name)
            (staged / name).chmod(0o644)
        (staged / MARKER).write_text(IDENTITY)
        if not target.exists():
            staged.rename(target)
            cleanup_path = None
        else:
            check_owned(target)
            # Replace all owned files as one directory so an interruption can
            # never leave Widget.qml, Backend.qml and Protocol.js mixed across
            # releases; unrelated user entries are carried into the new tree.
            _copy_unrelated_entries(target, staged)
            previous = _swap_directories(staged, target)
            cleanup_path = None
            _remove_tree(previous, "previous module")
    finally:
        _remove_tree(cleanup_path, "staging directory")
    return {"id": "alfc", "type": "qml", "source": str(target / "Widget.qml")}


def remove(target):
    if not check_owned(target):
        return
    for name in FILES:
        (target / name).unlink(missing_ok=True)
    # Keep ownership when unrelated files remain, allowing a later reinstall
    # and repeated removal without claiming a foreign directory.
    if any(entry.name != MARKER for entry in target.iterdir()):
        return
    (target / MARKER).unlink()
    try:
        target.rmdir()
    except OSError:
        # The module directory can remain writable even when its parent no
        # longer allows removing it. Keep the leftover directory recognizable
        # for repeated removal or reinstallation in that case. Exclusive
        # creation also avoids overwriting a marker added during cleanup.
        with (target / MARKER).open("x") as marker:
            marker.write(IDENTITY)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("install", "remove"))
    args = parser.parse_args()
    try:
        target = destination()
        if args.action == "install":
            snippet = install(target, Path(__file__).resolve().parent)
            print("Installed. Add this single entry to a bar.layout section in your shell.json:")
            print(json.dumps(snippet, ensure_ascii=False))
            print("Existing layouts, themes, bindings, and autostart files were preserved.")
        else:
            remove(target)
            print("Owned module removed. Remove its layout entry from your shell.json.")
    except (OSError, ValueError) as error:
        parser.exit(1, f"ALFC module: {error}\n")


if __name__ == "__main__":
    main()
