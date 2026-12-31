"""Run AI-written Python code in an isolated sandbox.

For three activity types (System Tool Implementation, Algorithm Model Development, and
Statistical Quantitative Analysis), the AI system writes Python code, and the code must
run. When a study uses a system built in an earlier activity, the participants interact
with that system through short Python scripts of their own.

The sandbox provides widely used libraries (numpy, scipy, scikit-learn, pandas, and
statsmodels), installed in advance by setup(). Setup is the only step that uses the
network. Generated code runs offline, and it cannot read the folders given as deny roots
(such as the run folder, which holds the paper text and the extracted outputs). Two
backends:

  macos   /usr/bin/sandbox-exec with an SBPL profile (see build_sandbox_profile). The
          code has no network access and can write only in its own temporary folder.
          It cannot read the deny roots, the user's home folder, or the folders of
          other runs; the files of the sandbox Python itself stay readable, as do
          system files. Before the first run, a self-test checks that a file under each
          deny root cannot be read and that nothing can be written outside the run's
          folder; if any check fails, nothing runs.
  docker  docker run --rm --network none, in the image built by setup(), with only the
          run's temporary folder mounted (at /work).

The only limit on a run is its time limit: the timeout, in seconds, chosen by the
caller. Output is returned in full, and the number of scripts and calls is not capped.

    sandbox = Sandbox("auto", deny_roots=[run_folder], timeout=seconds)
    result = sandbox.run_script({"generated_code.py": code}, "generated_code.py")
    result = sandbox.run_participant_script(script, {"n3": code_folder_of_n3})
"""
from __future__ import annotations

import functools
import hashlib
import json
import os
import platform
import re
import secrets
import shlex
import shutil
import signal
import stat
import subprocess
import sys
import tempfile
import time
import weakref
from pathlib import Path

HERE = Path(__file__).resolve().parent

LIBRARIES = ("numpy", "scipy", "scikit-learn", "pandas", "statsmodels")

# macos backend. setup() creates the environment below; when the environment variable
# is set, it names the interpreter to use instead.
VENV_DIR = HERE / ".venv_sandbox"
PYTHON_ENV_VAR = "HCIP_SANDBOX_PYTHON"
SANDBOX_EXEC = "/usr/bin/sandbox-exec"

# docker backend
DOCKER_IMAGE = "hci-portrait-sandbox:1"
DOCKER_BASE_IMAGE = "python:3.11-slim"

# Host environment variables that generated code sees on the macos backend. HOME,
# TMPDIR, and PYTHONPATH are set to the run's own folder.
ALLOWED_ENV = ("PATH", "LANG", "LC_ALL", "TERM")

# The only files staged from the code folder of an upstream system, besides the record
# files (*.md) in its upstream_records/ folder.
ALLOWED_UPSTREAM_FILES = ("generated_code.py", "system_interface.py", "system_description.json")

# Files that run_script() returns after a run.
OUTPUT_SUFFIXES = (".py", ".json", ".md", ".txt", ".csv")

# Folder in a participant's sandbox through which run() calls reach this process.
RPC_DIR_NAME = ".hcip_rpc"
RECEIPT_SOURCE = "parent-observed-rpc-controller"

# Seconds allowed for checking the environment (sandbox-exec, the Docker daemon, the
# self-test). Generated code is limited only by the caller's timeout.
CHECK_TIMEOUT = 60

SETUP_HINT = "Run `python generation/hcip.py setup-sandbox` first."


class SandboxUnavailable(RuntimeError):
    """No working sandbox is available, so no code is run (fail closed)."""


# ---------------------------------------------------------------- choosing a backend

def resolve_kind(kind: str = "auto") -> str:
    """Return "macos" or "docker" for kind "auto", "macos", or "docker".

    "auto" chooses macos on macOS when sandbox-exec works, and otherwise docker when the
    docker command and its daemon work. Raises SandboxUnavailable when the requested
    backend (for "auto": either backend) cannot be used.
    """
    if kind not in ("auto", "macos", "docker"):
        raise ValueError(f"unknown sandbox kind {kind!r} (use auto, macos, or docker)")
    problems = []
    if kind in ("auto", "macos"):
        problem = _macos_problem()
        if problem is None:
            return "macos"
        if kind == "macos":
            raise SandboxUnavailable(f"The macos sandbox cannot be used: {problem}.")
        problems.append(f"macos: {problem}")
    problem = _docker_problem()
    if problem is None:
        return "docker"
    if kind == "docker":
        raise SandboxUnavailable(f"The docker sandbox cannot be used: {problem}.")
    problems.append(f"docker: {problem}")
    raise SandboxUnavailable(
        "No sandbox is available for running generated code (" + "; ".join(problems) + "). "
        "On macOS the built-in sandbox-exec is used; elsewhere, install Docker and start it.")


@functools.lru_cache(maxsize=None)
def _macos_problem():
    """None when sandbox-exec can apply a profile here, otherwise the reason."""
    if platform.system() != "Darwin":
        return "this is not macOS"
    if not os.path.exists(SANDBOX_EXEC):
        return f"{SANDBOX_EXEC} was not found"
    profile = "(version 1)\n(allow default)\n(deny network*)\n"
    try:
        r = subprocess.run([SANDBOX_EXEC, "-p", profile, sys.executable, "-c", "pass"],
                           capture_output=True, text=True, timeout=CHECK_TIMEOUT)
    except (OSError, subprocess.TimeoutExpired) as exc:
        return f"sandbox-exec could not be started ({exc})"
    if r.returncode != 0:
        return f"sandbox-exec failed with exit code {r.returncode}: {r.stderr.strip()}"
    return None


def _docker_problem():
    """None when the docker command and its daemon work, otherwise the reason."""
    if not shutil.which("docker"):
        return "the docker command was not found"
    try:
        r = subprocess.run(["docker", "info", "--format", "{{.ServerVersion}}"],
                           capture_output=True, text=True, timeout=CHECK_TIMEOUT)
    except subprocess.TimeoutExpired:
        return f"docker info did not answer within {CHECK_TIMEOUT} seconds"
    except OSError as exc:
        return f"docker could not be started ({exc})"
    if r.returncode != 0 or not r.stdout.strip():
        return "the Docker daemon is not running (" + (r.stderr.strip() or "docker info failed") + ")"
    return None


def sandbox_python() -> str:
    """The interpreter that runs generated code on the macos backend."""
    override = os.environ.get(PYTHON_ENV_VAR)
    if override:
        return os.path.abspath(shutil.which(override) or override)
    return str(VENV_DIR / "bin" / "python")


# ---------------------------------------------------------------- installing the libraries

_VERSIONS_SCRIPT = (
    "import importlib.metadata as metadata\n"
    "import platform\n"
    "print('  Python ' + platform.python_version())\n"
    "for name in " + repr(list(LIBRARIES)) + ":\n"
    "    print('  ' + name + ' ' + metadata.version(name))\n"
)


def _step(argv, show=None, **kwargs) -> None:
    print("$ " + (show or shlex.join(argv)), flush=True)
    try:
        subprocess.run(argv, check=True, **kwargs)
    except (OSError, subprocess.CalledProcessError) as exc:
        raise SystemExit(f"Sandbox setup failed: {exc}")


def setup(kind: str = "auto") -> None:
    """Install the libraries that generated code may use. This is the only step that
    uses the network.

    macos: creates a virtual environment at generation/.venv_sandbox and installs the
    libraries into it with pip. docker: builds the image hci-portrait-sandbox:1 from
    python:3.11-slim with the same libraries.
    """
    kind = resolve_kind(kind)
    if kind == "macos":
        python = VENV_DIR / "bin" / "python"
        print(f"Creating a virtual environment for generated code at {VENV_DIR}")
        _step([sys.executable, "-m", "venv", str(VENV_DIR)])
        print(f"Installing {', '.join(LIBRARIES)}")
        _step([str(python), "-m", "pip", "install", *LIBRARIES])
        print("Installed:")
        _step([str(python), "-c", _VERSIONS_SCRIPT], show=f"{python} -c <print versions>")
        print(f"Generated code will run with {python} under {SANDBOX_EXEC}, without network access.")
        if os.environ.get(PYTHON_ENV_VAR):
            print(f"Note: {PYTHON_ENV_VAR} is set, so runs use {os.environ[PYTHON_ENV_VAR]} instead.")
        return
    dockerfile = (f"FROM {DOCKER_BASE_IMAGE}\n"
                  f"RUN pip install --no-cache-dir {' '.join(LIBRARIES)}\n"
                  "WORKDIR /work\n")
    print(f"Building the Docker image {DOCKER_IMAGE} from this Dockerfile:")
    print("".join("    " + line + "\n" for line in dockerfile.splitlines()), end="")
    _step(["docker", "build", "-t", DOCKER_IMAGE, "-"], input=dockerfile, text=True)
    print("Installed:")
    _step(["docker", "run", "--rm", "--network", "none", DOCKER_IMAGE, "python", "-c", _VERSIONS_SCRIPT],
          show=f"docker run --rm --network none {DOCKER_IMAGE} python -c <print versions>")
    print(f"Generated code will run in {DOCKER_IMAGE} without network access, "
          "with only its own folder mounted.")


# ---------------------------------------------------------------- macos profile

def _same_or_inside(path: str, folder: str) -> bool:
    return path == folder or path.startswith(folder.rstrip("/") + "/")


@functools.lru_cache(maxsize=None)
def python_folders(python: str) -> tuple:
    """Folders that hold the files of the sandbox Python: its environment (the folder above
    its bin/) and, for a virtual environment, the installation it was created from."""
    env = os.path.abspath(str(Path(python).parent.parent))
    folders = [env, os.path.realpath(env)]
    try:
        out = subprocess.run([python, "-c", "import sys; print(sys.base_prefix); print(sys.prefix)"],
                             capture_output=True, text=True, timeout=CHECK_TIMEOUT).stdout
    except (OSError, subprocess.TimeoutExpired):
        out = ""
    for line in out.splitlines():
        if line.strip():
            folders += [os.path.abspath(line.strip()), os.path.realpath(line.strip())]
    return tuple(dict.fromkeys(folders))


def build_sandbox_profile(work_dir, python, deny_roots) -> str:
    """The SBPL profile for one run on the macos backend.

    The rules are applied last match wins:
      - everything is allowed by default, then all network access and all writing are
        denied;
      - reading file contents (file-read-data) is denied under every deny root;
      - reading file contents is allowed again inside the folders of the sandbox Python
        (see python_folders), so that a Python kept inside a deny root still works;
      - reading and writing are allowed inside the run folder, and writing to the null
        device is allowed.

    SBPL details that this depends on:
      - Only file contents are denied, not file-read* as a whole. Directory metadata and
        path lookup stay allowed, so an interpreter under a deny root can still resolve
        its own path.
      - A wildcard `allow file-read*` does not override a specific `deny file-read-data`.
        A re-allow must name the same operation, so file-read-data is named explicitly.
      - Rules match resolved paths only: a rule spelled through a symbolic link (on
        macOS, /tmp and /var are links into /private) matches nothing. Every path is
        resolved first.
      - SBPL string literals process backslash escapes, so a path with a quote, a
        backslash, or a control character could silently fail to match. Such paths are
        refused.
      - A re-allowed folder that equals or contains a deny root would make that deny
        root readable again. That is refused too.
    """
    work = os.path.realpath(work_dir)
    env_folders = python_folders(str(python))
    denied = []
    for root in deny_roots:
        real = os.path.realpath(os.fspath(root))
        if real not in denied:
            denied.append(real)
    paths = denied + [work, *env_folders]
    unsafe = [p for p in paths if '"' in p or "\\" in p or any(ord(c) < 0x20 or ord(c) == 0x7F for c in p)]
    if unsafe:
        raise ValueError(f"path cannot be written safely into the sandbox profile: {unsafe}")
    for root in denied:
        for allowed in (*env_folders, work):
            if _same_or_inside(root, allowed):
                raise ValueError(f"{allowed} is allowed by the sandbox profile but equals or contains "
                                 f"the deny root {root}, which would become readable")
    rules = ["(version 1)", "(allow default)", "(deny network*)", "(deny file-write*)"]
    for root in denied:
        rules.append(f'(deny file-read-data (subpath "{root}"))')
    for env_path in env_folders:
        rules.append(f'(allow file-read-data (subpath "{env_path}"))')
    rules.append(f'(allow file-read* file-write* (subpath "{work}"))')
    rules.append(f'(allow file-read-data (subpath "{work}"))')
    rules.append('(allow file-write* (literal "/dev/null") (literal "/dev/dtracehelper"))')
    return "\n".join(rules) + "\n"


# The self-test, run under the same profile as generated code: files under the deny
# roots and in this sandbox's private folder must be unreadable, the private folder
# unwritable, and a local connection must be refused by the sandbox (EPERM) rather than
# by the closed port, so that the check sends no traffic.
_FIREWALL_PROBE = r'''
import json
import socket

with open("probe_input.json", encoding="utf-8") as handle:
    probe = json.load(handle)
print("probe-ok")
for path in probe["unreadable"]:
    try:
        with open(path, "rb") as handle:
            handle.read(1)
        print("READABLE " + path)
    except OSError:
        pass
for path in [probe["unwritable"]] + probe.get("unwritable_elsewhere", []):
    try:
        with open(path, "w") as handle:
            handle.write("x")
        print("WRITABLE " + path)
    except OSError:
        pass
try:
    connection = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        connection.settimeout(5)
        connection.connect(("127.0.0.1", 9))
        print("NETWORK_OPEN connected")
    finally:
        connection.close()
except PermissionError:
    pass
except OSError as error:
    print("NETWORK_OPEN " + type(error).__name__)
'''

# The docker self-test: the container must have no IPv4 route (--network none).
_DOCKER_PROBE = r'''
import os
print("probe-ok")
with open("/proc/net/route") as handle:
    routes = handle.read().splitlines()[1:]
if routes:
    print("NETWORK_OPEN interfaces: " + " ".join(sorted(os.listdir("/sys/class/net"))))
'''


def _sample_file(root: str, allowed=()):
    """A regular file under root (or root itself) that this process can read, or None.

    Files inside the folders in `allowed` (the sandbox Python's environment, which the
    profile makes readable on purpose) are skipped.
    """
    def usable(path):
        if any(_same_or_inside(path, folder) for folder in allowed):
            return False
        try:
            mode = os.lstat(path).st_mode
        except OSError:
            return False
        return stat.S_ISREG(mode) and os.access(path, os.R_OK)

    if usable(root):
        return root
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = sorted(d for d in dirnames
                             if not any(_same_or_inside(os.path.join(dirpath, d), f) for f in allowed))
        for name in sorted(filenames):
            path = os.path.join(dirpath, name)
            if usable(path):
                return path
    return None


# ---------------------------------------------------------------- processes and files

def _signal_group(process, name: str) -> None:
    sig = getattr(signal, name, None)
    try:
        if sig is not None and hasattr(os, "killpg"):
            os.killpg(process.pid, sig)
        elif process.poll() is None:
            process.kill()
    except OSError:
        pass


def _stop(process, container) -> None:
    """End the sandboxed program and everything it started."""
    if container is not None and process.poll() is None:
        # Ending the docker client does not end the container; the daemon must.
        try:
            subprocess.run(["docker", "kill", container], capture_output=True, timeout=CHECK_TIMEOUT)
        except (OSError, subprocess.TimeoutExpired):
            pass
    if process.poll() is None:
        _signal_group(process, "SIGTERM")
        try:
            process.wait(timeout=1)
        except subprocess.TimeoutExpired:
            _signal_group(process, "SIGKILL")
            process.wait()
    # Programs that the code started in the background end with the run.
    _signal_group(process, "SIGKILL")


def _supervise(process, timeout, service, container) -> bool:
    """Wait until the process ends or the time limit passes; True when it timed out.

    service(remaining_seconds), when given, is called while waiting and returns True
    when it handled something.
    """
    deadline = time.monotonic() + timeout
    timed_out = False
    try:
        while process.poll() is None:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                timed_out = True
                break
            if service is None:
                try:
                    process.wait(timeout=remaining)
                except subprocess.TimeoutExpired:
                    pass
            elif not service(remaining):
                time.sleep(0.01)
    finally:
        _stop(process, container)
    return timed_out


def _read_output(path: Path) -> str:
    try:
        return path.read_bytes().decode("utf-8", errors="replace")
    except OSError:
        return ""


def _read_regular(path) -> bytes:
    """The contents of a regular file with a single link, never following a symbolic link.

    Sandboxed code may have created the path. A symbolic or hard link could point at a
    file that the code itself cannot read but this process can.
    """
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
    fd = os.open(path, flags)
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            raise ValueError(f"{os.path.basename(path)} is not a plain file")
        chunks = []
        while True:
            chunk = os.read(fd, 1 << 20)
            if not chunk:
                return b"".join(chunks)
            chunks.append(chunk)
    finally:
        os.close(fd)


def _remove(path: Path) -> None:
    try:
        path.unlink()
    except FileNotFoundError:
        pass
    except OSError:
        shutil.rmtree(path, ignore_errors=True)


def _inside(work: Path, rel) -> Path:
    """work/rel, refusing a path that would leave the run folder."""
    rel_path = Path(rel)
    if not rel_path.parts or rel_path.is_absolute() or rel_path.anchor or ".." in rel_path.parts:
        raise ValueError(f"path is not inside the sandbox folder: {rel!r}")
    return work / rel_path


def _write_files(work: Path, files: dict) -> None:
    for rel, content in (files or {}).items():
        dst = _inside(work, rel)
        dst.parent.mkdir(parents=True, exist_ok=True)
        if isinstance(content, bytes):
            dst.write_bytes(content)
        else:
            dst.write_text(content, encoding="utf-8")


def _skip_links(dirpath, names):
    return [n for n in names if os.path.islink(os.path.join(dirpath, n))]


def _copy_staged(work: Path, staged: dict) -> None:
    """Copy each source folder to its relative folder (a source file to its relative path)."""
    for rel, source in (staged or {}).items():
        dst = _inside(work, rel)
        source = Path(source)
        if source.is_dir():
            shutil.copytree(source, dst, ignore=_skip_links, dirs_exist_ok=True)
        elif source.is_file():
            dst.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, dst)
        else:
            raise FileNotFoundError(f"staged source does not exist: {source}")


def _collect_files(work: Path) -> dict:
    """Every .py/.json/.md/.txt/.csv file in the run folder, by relative path."""
    files = {}
    for dirpath, dirnames, filenames in os.walk(work):
        dirnames.sort()
        for name in sorted(filenames):
            if os.path.splitext(name)[1].lower() not in OUTPUT_SUFFIXES:
                continue
            path = os.path.join(dirpath, name)
            try:
                data = _read_regular(path)
            except (OSError, ValueError):
                continue
            files[Path(path).relative_to(work).as_posix()] = data.decode("utf-8", errors="replace")
    return files


# ---------------------------------------------------------------- response extraction

# Labeled fenced block: ```python:filename.py ... ```. The closing fence must start its
# own line, so a ``` inside a line of code cannot close the block.
LABELED_BLOCK = re.compile(
    r"```(?:python|py|json):(\S+)[ \t]*\n(.*?)\n```[ \t]*$",
    re.DOTALL | re.MULTILINE)

PLAIN_PY_BLOCK = re.compile(
    r"```(?:python|py)[ \t]*\n(.*?)\n```[ \t]*$",
    re.DOTALL | re.MULTILINE)


def extract_fenced_python(response: str):
    """The first explicit ```python block, or None. Used for participant turns: prose
    that merely mentions code must not trigger execution."""
    m = PLAIN_PY_BLOCK.search(response)
    return m.group(1).strip() if m else None


def extract_labeled_blocks(response_text: str) -> dict:
    """{filename: content} from labeled fences; base names only, .py and .json only."""
    result = {}
    for filename, content in LABELED_BLOCK.findall(response_text):
        filename = os.path.basename(filename.replace("\\", "/"))
        if not filename or len(filename) > 100:
            continue
        if os.path.splitext(filename)[1] not in (".py", ".json"):
            continue
        result[filename] = content.strip()
    return result


def split_deliverable_and_code(response_text: str):
    """(markdown_deliverable, {filename: content}).

    Labeled blocks are removed from the deliverable wherever they appear. If there is no
    labeled generated_code.py, the first plain ```python block becomes generated_code.py
    and is removed too. Other fenced examples stay in the Markdown.
    """
    files = extract_labeled_blocks(response_text)
    markdown = LABELED_BLOCK.sub("", response_text)
    if "generated_code.py" not in files:
        m = PLAIN_PY_BLOCK.search(markdown)
        if m:
            files["generated_code.py"] = m.group(1).strip()
            markdown = markdown[:m.start()] + markdown[m.end():]
    markdown = re.sub(r"\n{3,}", "\n\n", markdown).strip()
    return markdown, files


# ---------------------------------------------------------------- participant-safe descriptions

def _package_name(node_id) -> str:
    return re.sub(r"\W", "_", str(node_id))


def _safe_desc_fields(text: str) -> dict:
    """The participant-safe fields of a system_description.json: name and
    user_facing_summary only. Robust to JSON that is not an object or does not parse."""
    try:
        d = json.loads(text)
    except (ValueError, TypeError):
        d = None
    if not isinstance(d, dict):
        return {"name": "the system", "user_facing_summary": ""}
    return {"name": d.get("name", "the system"),
            "user_facing_summary": d.get("user_facing_summary", "")}


_SCHEMA_TYPE_WORDS = (
    # Containers come before scalar words: a description such as "numeric mapping" or
    # "string list" asks the caller to build the container, not to pass one scalar.
    ("object", ("object", "dict", "mapping", "json")),
    ("array", ("array", "list", "sequence")),
    ("boolean", ("bool", "boolean", "true", "false")),
    ("integer", ("integer", "int", "count")),
    ("number", ("number", "numeric", "float", "score")),
    ("string", ("string", "str", "text")),
)


def _safe_schema_type(value) -> str:
    """Reduce a value from a system description to a type label without its meaning.

    Description prose can contain the research question or the answer. Participants need
    the shape of the interface, not that prose, so only a small type vocabulary is kept.
    """
    if isinstance(value, bool):
        return "boolean"
    if isinstance(value, int):
        return "integer"
    if isinstance(value, float):
        return "number"
    if isinstance(value, list):
        return "array"
    if isinstance(value, dict):
        return "object"
    lowered = str(value or "").lower()
    for label, words in _SCHEMA_TYPE_WORDS:
        if any(re.search(rf"\b{re.escape(word)}\b", lowered) for word in words):
            return label
    return "value"


def participant_safe_io_guidance(description) -> dict:
    """Input and output shape of a system, without the prose its builder wrote.

    Field names are part of the interface and are kept: without names such as
    ``condition`` or ``measured_points``, a real ``run(input_data)`` call can become
    impossible. Values are reduced to type labels, so that a description written with
    knowledge of the research question cannot pass its rationale or expected findings
    to participants.
    """
    if not isinstance(description, dict):
        return {"input": "one JSON-like value", "output": "a JSON-like value"}

    field_budget = [0]

    def _shape(value, direction: str, depth: int = 0):
        if isinstance(value, dict):
            fields = {}
            for raw_key, raw_value in list(value.items())[:50]:
                if field_budget[0] >= 50:
                    break
                key = re.sub(r"[\x00-\x1f\x7f]+", "", str(raw_key)).strip()[:80]
                if not key:
                    continue
                # Description, default, and example text in a JSON schema is prose, not
                # something a call must supply.
                if (
                    depth > 0
                    and key.lower() in {
                        "description", "default", "example", "examples",
                        "title", "purpose",
                    }
                ):
                    continue
                field_budget[0] += 1
                if isinstance(raw_value, dict) and depth < 3:
                    fields[key] = _shape(raw_value, direction, depth + 1)
                elif isinstance(raw_value, list) and depth < 3:
                    fields[key] = {
                        "kind": "array",
                        "items": (
                            _shape(raw_value[0], direction, depth + 1)
                            if raw_value else "value"
                        ),
                    }
                else:
                    fields[key] = _safe_schema_type(raw_value)
            if fields:
                return {"kind": "object", "fields": fields}
            return {"kind": "object", "fields": {}}
        if isinstance(value, list):
            return {"kind": "array"}
        if value is None:
            return f"one JSON-like {direction} value"
        return {"kind": _safe_schema_type(value)}

    return {
        "input": _shape(description.get("inputs"), "input"),
        "output": _shape(description.get("outputs"), "output"),
    }


def safe_system_descriptions(systems: dict) -> tuple:
    """(descriptions_text, import_lines) for the participant prompt.

    The purpose and the free-text inputs and outputs were written by an AI system that
    saw the full task brief, so they are never shown. Each system appears with its name,
    its user-facing summary, and its input and output shape reduced to field names and
    type labels.
    """
    descs, imports = [], []
    for nid, code_dir in (systems or {}).items():
        name, summary = "the system", ""
        guidance = participant_safe_io_guidance(None)
        try:
            d = json.loads((Path(code_dir) / "system_description.json").read_text(encoding="utf-8"))
        except (OSError, ValueError):
            d = None
        if isinstance(d, dict):
            name = d.get("name", name)
            summary = d.get("user_facing_summary") or ""
            guidance = participant_safe_io_guidance(d)
        header = f"- {name}: {summary}" if summary else f"- {name}"
        descs.append(
            header
            + "\n  Participant-safe I/O shape: "
            + json.dumps(guidance, sort_keys=True, ensure_ascii=False)
        )
        imports.append(f"   from upstream.{_package_name(nid)}.system_interface import describe, run")
    return "\n".join(descs), "\n".join(imports)


_PARTICIPANT_ERROR_SUMMARY = re.compile(
    r"^(?:ERROR:\s*)?"
    r"(?P<kind>[A-Za-z_][A-Za-z0-9_.]*(?:Error|Exception)):\s*"
    r"(?P<message>.+)$"
)
_PARTICIPANT_ABSOLUTE_PATH = re.compile(
    r"(?<![A-Za-z0-9_])(?:/[A-Za-z0-9_.-]+){2,}"
)


def participant_repair_diagnostic(stderr) -> str:
    """One exception summary from a participant script's stderr, without traceback,
    source lines, or file paths (paths become <path>)."""
    text = re.sub(r"[\x00-\x08\x0b-\x1f\x7f]+", "", str(stderr or ""))
    candidates = []
    for raw_line in text.splitlines():
        match = _PARTICIPANT_ERROR_SUMMARY.fullmatch(raw_line.strip())
        if not match:
            continue
        message = match.group("message").strip()
        if (
            not message
            or "traceback" in message.lower()
            or "system run raised or timed out" in message.lower()
        ):
            continue
        message = _PARTICIPANT_ABSOLUTE_PATH.sub("<path>", message)
        candidates.append(f"{match.group('kind')}: {message}")
    if candidates:
        return candidates[-1]
    if not text.strip():
        return ""
    return ("System interaction failed; revise the input to match the "
            "participant-safe interface guidance.")


def _interface_contract_fingerprint(code_dir: Path) -> str:
    """SHA-256 over the system's code and the participant-safe shape of its interface."""
    code_dir = Path(code_dir)
    interface = (
        (code_dir / "system_interface.py").read_bytes()
        if (code_dir / "system_interface.py").is_file()
        else b""
    )
    implementation = (
        (code_dir / "generated_code.py").read_bytes()
        if (code_dir / "generated_code.py").is_file()
        else b""
    )
    try:
        description = json.loads((code_dir / "system_description.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        description = None
    guidance = json.dumps(
        participant_safe_io_guidance(description),
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=False,
    ).encode()
    digest = hashlib.sha256()
    digest.update(b"hci-participant-interface-contract.v1\0")
    digest.update(interface)
    digest.update(b"\0")
    digest.update(implementation)
    digest.update(b"\0")
    digest.update(guidance)
    return digest.hexdigest()


# ---------------------------------------------------------------- staging upstream systems

def _rewrite_bare_imports(text: str) -> str:
    """Make the imports in a staged system_interface.py package-relative, so that two
    staged systems cannot resolve each other's generated_code."""
    text = re.sub(r"^(\s*)from generated_code import ",
                  r"\1from .generated_code import ", text, flags=re.M)
    text = re.sub(r"^(\s*)import generated_code\b",
                  r"\1from . import generated_code", text, flags=re.M)
    return text


def _participant_rpc_proxy(node_id: str, safe: dict, wait_seconds: float) -> str:
    """The system_interface.py that a participant imports in place of the real one.

    describe() returns only the participant-safe fields (name and user-facing summary),
    whatever the system's own describe() returns. run() writes one request atomically
    into the RPC folder and waits for the reply of this process, which runs the real
    system in a separate sandbox. A participant can write any file in its own sandbox,
    but only this process counts successful calls, and only after running the system.
    """
    return (
        "import json as _hcip_json\n"
        "import os as _hcip_os\n"
        "import time as _hcip_time\n"
        "import uuid as _hcip_uuid\n"
        "from pathlib import Path as _HcipPath\n"
        f"_HCIP_NODE_ID = {str(node_id)!r}\n"
        f"_HCIP_RPC_DIR = _HcipPath(__file__).resolve().parents[2] / {RPC_DIR_NAME!r}\n"
        f"_HCIP_SAFE_DESCRIPTION = _hcip_json.loads({json.dumps(safe, ensure_ascii=False)!r})\n"
        f"_HCIP_WAIT_SECONDS = {float(wait_seconds)!r}\n"
        "def describe():\n"
        "    return dict(_HCIP_SAFE_DESCRIPTION)\n"
        "def run(input_data):\n"
        "    if not isinstance(input_data, dict):\n"
        "        raise TypeError('run(input_data) requires a dictionary')\n"
        "    _request_id = _hcip_uuid.uuid4().hex\n"
        "    _request = _HCIP_RPC_DIR / (_request_id + '.request.json')\n"
        "    _request_tmp = _HCIP_RPC_DIR / (_request_id + '.request.tmp')\n"
        "    _response = _HCIP_RPC_DIR / (_request_id + '.response.json')\n"
        "    _payload = {'request_id': _request_id, 'node_id': _HCIP_NODE_ID,\n"
        "                'input': input_data}\n"
        "    _request_tmp.write_text(_hcip_json.dumps(_payload, ensure_ascii=False),\n"
        "                            encoding='utf-8')\n"
        "    _hcip_os.replace(_request_tmp, _request)\n"
        "    _deadline = _hcip_time.monotonic() + _HCIP_WAIT_SECONDS\n"
        "    while not _response.exists():\n"
        "        if _hcip_time.monotonic() >= _deadline:\n"
        "            raise TimeoutError('parent-controlled system interaction timed out')\n"
        "        _hcip_time.sleep(0.01)\n"
        "    _reply = _hcip_json.loads(_response.read_text(encoding='utf-8'))\n"
        "    _response.unlink(missing_ok=True)\n"
        "    if _reply.get('ok') is not True:\n"
        "        raise RuntimeError(str(_reply.get('error') or\n"
        "                               'system interaction failed'))\n"
        "    _result = _reply.get('result')\n"
        "    if not isinstance(_result, dict):\n"
        "        raise RuntimeError('system interaction returned a non-object')\n"
        "    return _result\n"
    )


def stage_upstream(sandbox_dir, systems: dict, participant_safe: bool = False,
                   wait_seconds: float = None) -> list:
    """Stage upstream systems as importable packages upstream/<node_id>/.

    Returns the PYTHONPATH entries: the sandbox folder only. Bare imports inside a staged
    system_interface.py are rewritten to package-relative ones instead.

    By default, a system is staged with its allowed files and its record files, for code
    that builds on it. With participant_safe=True, only the participant-safe description
    and an RPC proxy are staged (see _participant_rpc_proxy); the generated code never
    enters the participant's sandbox, and record files, which can reveal the study's
    conditions and measures, are left out. wait_seconds is then how long a run() call
    waits for its reply.
    """
    sandbox_dir = Path(sandbox_dir)
    up_root = sandbox_dir / "upstream"
    up_root.mkdir(exist_ok=True)
    (up_root / "__init__.py").write_text("")
    for node_id, code_dir in (systems or {}).items():
        pkg = up_root / _package_name(node_id)
        pkg.mkdir(exist_ok=True)
        (pkg / "__init__.py").write_text("")
        code_dir = Path(code_dir)
        if participant_safe:
            if wait_seconds is None:
                raise ValueError("participant-safe staging needs wait_seconds")
            desc_path = code_dir / "system_description.json"
            safe = (_safe_desc_fields(desc_path.read_text(encoding="utf-8", errors="replace"))
                    if desc_path.exists() else {"name": "the system", "user_facing_summary": ""})
            (pkg / "system_interface.py").write_text(
                _participant_rpc_proxy(str(node_id), safe, wait_seconds), encoding="utf-8")
            (pkg / "system_description.json").write_text(json.dumps(safe, ensure_ascii=False),
                                                         encoding="utf-8")
            continue
        for fname in sorted(ALLOWED_UPSTREAM_FILES):
            src = code_dir / fname
            if not src.is_file():
                continue
            if fname == "system_interface.py":
                # surrogateescape keeps any bytes that are not UTF-8 unchanged
                content = _rewrite_bare_imports(src.read_text(encoding="utf-8", errors="surrogateescape"))
                (pkg / fname).write_text(content, encoding="utf-8", errors="surrogateescape")
            else:
                shutil.copyfile(src, pkg / fname)
        rec_dir = code_dir / "upstream_records"
        if rec_dir.is_dir():
            dst = pkg / "upstream_records"
            dst.mkdir(exist_ok=True)
            for f in sorted(rec_dir.glob("*.md")):
                if f.is_file():
                    shutil.copyfile(f, dst / f.name)
    return [str(sandbox_dir)]


# Runs the participant's code with exec(): a syntax error in it is reported like any
# other error, and when the code prints nothing, its result-like variables are printed
# as JSON.
_PARTICIPANT_RUNNER = '''\
import sys, io, json, traceback

orig_stdout = sys.stdout
capture = io.StringIO()
sys.stdout = capture

_exec_locals = {}
_error = None
try:
    _code = open("participant_code.py", encoding="utf-8").read()
    _compiled = compile(_code, "participant_code.py", "exec")
    exec(_compiled, _exec_locals)
except Exception as _e:
    _error = _e

sys.stdout = orig_stdout
captured = capture.getvalue()

if captured.strip():
    print(captured, end="" if captured.endswith("\\n") else "\\n")
if _error:
    print(f"ERROR: {type(_error).__name__}: {_error}", file=sys.stderr)
    traceback.print_exception(type(_error), _error, _error.__traceback__,
                              file=sys.stderr)
    raise SystemExit(1)
elif not captured.strip():
    # Nothing printed and no error: print the result-like variables
    safe = {k: v for k, v in _exec_locals.items()
            if not k.startswith("_") and not callable(v)
            and k not in ("sys", "io", "json", "os", "traceback")}
    if safe:
        try:
            print(json.dumps(safe, indent=2, default=str))
        except Exception:
            for k, v in safe.items():
                print(f"{k} = {v!r}")
'''


def _explicit_error_envelope(value):
    """The reason a run() result reports failure, or None.

    Generated interfaces sometimes catch an exception and return {"error": ...} or
    {"status": "error", ...}, so returning without an exception is not enough to count
    as a usable interaction.
    """
    if not isinstance(value, dict):
        return "run() returned a non-object"
    normalized = {
        str(key).strip().lower(): item for key, item in value.items()
    }
    status = normalized.get("status")
    if isinstance(status, str) and status.strip().lower() in {
        "error", "failed", "failure", "invalid", "exception",
    }:
        return f"run() returned status={status!r}"
    status_code = normalized.get("status_code")
    if isinstance(status_code, int) and not isinstance(status_code, bool) \
            and status_code >= 400:
        return f"run() returned status_code={status_code}"
    for key in ("success", "ok"):
        flag = normalized.get(key)
        if flag is False or (
            isinstance(flag, str) and flag.strip().lower() == "false"
        ):
            return f"run() returned {key}=false"
    error = normalized.get("error")
    if error not in (None, False, "", 0, [], {}):
        return "run() returned a non-empty error field"
    return None


def _atomic_json_response(path: Path, value: dict) -> None:
    temp = path.with_suffix(path.suffix + f".tmp-{secrets.token_hex(8)}")
    temp.write_text(
        json.dumps(value, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    os.replace(temp, path)


# ---------------------------------------------------------------- the sandbox

class Sandbox:
    """Runs generated code under one backend, never reading the deny roots.

    kind is "auto", "macos", or "docker". deny_roots are the paths the code must never
    read, such as the run folder that holds the paper text and the extracted outputs.
    timeout is the time limit of each run, in seconds.

    The self-test runs before the first script; call check() to run it earlier, for
    example before any model is called.
    """

    def __init__(self, kind: str, deny_roots: list, timeout: int):
        if isinstance(timeout, bool) or not isinstance(timeout, (int, float)) or timeout <= 0:
            raise ValueError("timeout must be a positive number of seconds")
        self.kind = resolve_kind(kind)
        self.timeout = timeout
        roots = []
        for root in deny_roots or []:
            real = os.path.realpath(os.path.expanduser(os.fspath(root)))
            if real not in roots:
                roots.append(real)
        self.python = sandbox_python() if self.kind == "macos" else None
        if self.kind == "macos":
            # the code may not read the user's files; the folders of the sandbox Python stay readable
            home = os.path.realpath(os.path.expanduser("~"))
            keep = python_folders(self.python) if os.path.isfile(self.python) else ()
            if home not in roots and not any(_same_or_inside(home, folder) for folder in keep):
                roots.append(home)
        self.deny_roots = roots
        # Every run gets a folder inside this private folder. On macos the profile denies
        # the private folder and allows only the run's own folder, so concurrent runs
        # (a participant script and the system it calls) cannot read each other's files.
        self._root = Path(tempfile.mkdtemp(prefix="hcip_sbx_"))
        self._root_real = os.path.realpath(self._root)
        self._cleanup = weakref.finalize(self, shutil.rmtree, str(self._root), True)
        self._docker_user = []
        self._ready = False

    def close(self) -> None:
        """Remove the sandbox's temporary folders (also done when the object is collected)."""
        self._cleanup()

    def __enter__(self):
        return self

    def __exit__(self, *exc_info):
        self.close()

    # ------------------------------------------------------------ public runs

    def check(self) -> None:
        """Run the self-test now, if it has not run yet. Raises SandboxUnavailable."""
        if self._ready:
            return
        if self.kind == "macos":
            self._self_test_macos()
        else:
            self._self_test_docker()
        self._ready = True

    def run_script(self, files: dict, target: str, staged: dict = None, systems: dict = None) -> dict:
        """Run `python <target>` in a fresh temporary folder.

        files:   {relative path: text} written into the folder.
        staged:  {relative path: source path} copied into the folder before the run: a
                 source folder becomes that folder (for example record files), a source
                 file becomes that file.
        systems: {node_id: code folder of an upstream system}, staged as the importable
                 package upstream/<node_id>/ (see stage_upstream), so that the code can
                 run `from upstream.<node_id>.system_interface import describe, run`.

        The working directory, HOME, and TMPDIR are the temporary folder, which is also
        the only PYTHONPATH entry. Returns {"ran" (exit code 0 within the time limit),
        "returncode", "stdout", "stderr", "timed_out", "sandbox", "files"}, where files
        holds every .py, .json, .md, .txt, and .csv file in the folder after the run, by
        relative path, so that the caller can save them.
        """
        return self._run(files, target, staged, systems, self.timeout, collect=True)

    def run_participant_script(self, script: str, systems: dict) -> dict:
        """Run a participant's script, with the systems available as
        upstream.<node_id>.system_interface.

        systems: {node_id: code folder holding system_description.json, generated_code.py,
        and system_interface.py}. The participant's sandbox holds only a proxy for each
        system (see _participant_rpc_proxy); on macos, the code folders are also added to
        its deny roots. Each run() call is carried out by this process, which runs the
        real system in a separate sandbox and counts the call as successful only when
        run() returned a result that does not report an error.

        Returns {"ran", "returncode", "stdout", "stderr", "timed_out", "sandbox",
        "successful_run_calls", "successful_run_nodes", "interaction_receipts",
        "interaction_receipt_valid", "interaction_receipt_source",
        "interface_contract_fingerprints"}.
        """
        self.check()
        systems = {str(node_id): Path(code_dir) for node_id, code_dir in (systems or {}).items()}
        fingerprints = {node_id: _interface_contract_fingerprint(code_dir)
                        for node_id, code_dir in systems.items()}
        receipts = []
        base = self._new_base()
        try:
            work = base / "work"
            rpc_dir = work / RPC_DIR_NAME
            rpc_dir.mkdir()
            stage_upstream(work, systems, participant_safe=True, wait_seconds=self.timeout)
            (work / "participant_code.py").write_text(script, encoding="utf-8")
            (work / "participant_script.py").write_text(_PARTICIPANT_RUNNER, encoding="utf-8")
            returncode, stdout, stderr, timed_out = self._execute(
                base, "participant_script.py", self.timeout,
                extra_deny=[str(code_dir) for code_dir in systems.values()],
                service=lambda remaining: self._service_participant_rpc(
                    rpc_dir, systems, receipts, remaining))
        finally:
            shutil.rmtree(base, ignore_errors=True)
        return {
            "ran": returncode == 0 and not timed_out,
            "returncode": returncode,
            "stdout": stdout,
            "stderr": stderr,
            "timed_out": timed_out,
            "sandbox": self.kind,
            "successful_run_calls": len(receipts),
            "successful_run_nodes": sorted({item["node_id"] for item in receipts}),
            "interaction_receipts": receipts,
            "interaction_receipt_valid": True,
            "interaction_receipt_source": RECEIPT_SOURCE,
            "interface_contract_fingerprints": fingerprints,
        }

    # ------------------------------------------------------------ running

    def _new_base(self) -> Path:
        """A new folder for one run: work/ is the sandbox folder; stdout and stderr are
        captured beside it, out of the code's reach."""
        base = Path(tempfile.mkdtemp(prefix="run_", dir=str(self._root)))
        (base / "work").mkdir()
        return base

    def _run(self, files, target, staged, systems, timeout, collect) -> dict:
        self.check()
        base = self._new_base()
        try:
            work = base / "work"
            _write_files(work, files)
            _copy_staged(work, staged)
            if systems:
                stage_upstream(work, {str(k): Path(v) for k, v in systems.items()})
            target = _inside(work, target).relative_to(work).as_posix()
            returncode, stdout, stderr, timed_out = self._execute(base, target, timeout)
            result = {"ran": returncode == 0 and not timed_out, "returncode": returncode,
                      "stdout": stdout, "stderr": stderr, "timed_out": timed_out,
                      "sandbox": self.kind}
            if collect:
                result["files"] = _collect_files(work)
            return result
        finally:
            shutil.rmtree(base, ignore_errors=True)

    def _execute(self, base: Path, target: str, timeout, extra_deny=(), service=None):
        """Run `python <target>` in base/work. Returns (returncode, stdout, stderr,
        timed_out); after a timeout, returncode is -1 and stderr ends with TIMEOUT."""
        work = base / "work"
        container = None
        if self.kind == "macos":
            deny = self.deny_roots + [self._root_real] + [os.path.realpath(p) for p in extra_deny]
            try:
                profile = build_sandbox_profile(work, self.python, deny)
            except ValueError as exc:
                raise SandboxUnavailable(f"The macos sandbox cannot be set up: {exc}") from exc
            argv = [SANDBOX_EXEC, "-p", profile, self.python, str(work / target)]
            env = {k: os.environ[k] for k in ALLOWED_ENV if k in os.environ}
            env.update(PYTHONPATH=str(work), HOME=str(work), TMPDIR=str(work))
        else:
            container = "hcip-sbx-" + secrets.token_hex(8)
            argv = (["docker", "run", "--rm", "--name", container, "--network", "none", "--pull", "never"]
                    + self._docker_user
                    + ["-e", "HOME=/work", "-e", "TMPDIR=/work", "-e", "PYTHONPATH=/work",
                       "-v", f"{work}:/work", "-w", "/work", DOCKER_IMAGE, "python", target])
            env = None  # the docker command itself needs the caller's environment
        stdout_path, stderr_path = base / "stdout", base / "stderr"
        with open(stdout_path, "wb") as stdout, open(stderr_path, "wb") as stderr:
            try:
                process = subprocess.Popen(argv, stdin=subprocess.DEVNULL, stdout=stdout, stderr=stderr,
                                           cwd=str(work), env=env, start_new_session=True)
            except OSError as exc:
                raise SandboxUnavailable(f"The {self.kind} sandbox could not be started: {exc}") from exc
        timed_out = _supervise(process, timeout, service, container)
        out, err = _read_output(stdout_path), _read_output(stderr_path)
        returncode = process.returncode
        if not timed_out and self._launcher_failed(returncode, err):
            # The sandbox itself failed, not the code: never report this as a code result.
            raise SandboxUnavailable(
                f"The {self.kind} sandbox failed to start the code (exit code {returncode}): {err.strip()}")
        if timed_out:
            returncode = -1
            err += ("\n" if err and not err.endswith("\n") else "") + "TIMEOUT"
        return returncode, out, err, timed_out

    def _launcher_failed(self, returncode, stderr: str) -> bool:
        head = stderr.lstrip()
        if self.kind == "macos":
            return returncode in (64, 65, 71) and head.startswith("sandbox-exec:")
        return returncode in (125, 126, 127) and (head.startswith("docker:")
                                                  or head.startswith("Error response from daemon"))

    # ------------------------------------------------------------ self-tests

    def _self_test_macos(self) -> None:
        python = self.python
        if not (os.path.isfile(python) and os.access(python, os.X_OK)):
            raise SandboxUnavailable(f"No Python for the sandbox at {python}. {SETUP_HINT} "
                                     f"(or set {PYTHON_ENV_VAR} to an interpreter that has the libraries)")
        env_folders = python_folders(python)
        unreadable = [f for f in (_sample_file(root, env_folders) for root in self.deny_roots) if f]
        outside = [os.path.join(tempfile.gettempdir(), "hcip_sbx_probe_" + secrets.token_hex(6)),
                   os.path.join(os.path.expanduser("~"), ".hcip_sbx_probe_" + secrets.token_hex(6))]
        base = self._new_base()
        try:
            # A file in this sandbox's private folder, outside the probe's own run folder,
            # stands in for the folders of other runs.
            canary = base / "canary.txt"
            canary.write_text("canary\n")
            probe = {"unreadable": unreadable + [str(canary)], "unwritable": str(base / "written.txt"),
                     "unwritable_elsewhere": outside}
            _write_files(base / "work", {"probe.py": _FIREWALL_PROBE, "probe_input.json": json.dumps(probe)})
            returncode, out, err, timed_out = self._execute(base, "probe.py", CHECK_TIMEOUT)
            if timed_out or returncode != 0 or "probe-ok" not in out.splitlines():
                raise SandboxUnavailable(
                    "The macos sandbox self-test did not run: " + (err.strip() or f"exit code {returncode}"))
            failures = [line for line in out.splitlines()
                        if line.startswith(("READABLE ", "WRITABLE ", "NETWORK_OPEN"))]
            if failures:
                raise SandboxUnavailable("The macos sandbox failed its self-test, so no code is run: "
                                         + "; ".join(failures))
        finally:
            shutil.rmtree(base, ignore_errors=True)
            for path in outside:       # present only if the sandbox failed to stop the write
                try:
                    os.remove(path)
                except OSError:
                    pass

    def _self_test_docker(self) -> None:
        try:
            r = subprocess.run(["docker", "image", "inspect", DOCKER_IMAGE],
                               capture_output=True, text=True, timeout=CHECK_TIMEOUT)
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise SandboxUnavailable(f"Docker did not answer: {exc}") from exc
        if r.returncode != 0:
            raise SandboxUnavailable(f"The Docker image {DOCKER_IMAGE} does not exist. {SETUP_HINT}")
        # On Linux, run as the calling user so that files written in the mounted folder
        # belong to that user and can be read and removed (rootless Docker maps this itself).
        if platform.system() == "Linux" and hasattr(os, "getuid"):
            try:
                info = subprocess.run(["docker", "info", "--format", "{{json .SecurityOptions}}"],
                                      capture_output=True, text=True, timeout=CHECK_TIMEOUT).stdout
            except (OSError, subprocess.TimeoutExpired):
                info = ""
            if "rootless" not in info:
                self._docker_user = ["--user", f"{os.getuid()}:{os.getgid()}"]
        base = self._new_base()
        try:
            _write_files(base / "work", {"probe.py": _DOCKER_PROBE})
            returncode, out, err, timed_out = self._execute(base, "probe.py", CHECK_TIMEOUT)
            if timed_out or returncode != 0 or "probe-ok" not in out.splitlines():
                raise SandboxUnavailable(
                    "The docker sandbox self-test did not run: " + (err.strip() or f"exit code {returncode}"))
            failures = [line for line in out.splitlines() if line.startswith("NETWORK_OPEN")]
            if failures:
                raise SandboxUnavailable("The docker sandbox failed its self-test, so no code is run: "
                                         + "; ".join(failures))
        finally:
            shutil.rmtree(base, ignore_errors=True)

    # ------------------------------------------------------------ participant interaction

    def _service_participant_rpc(self, rpc_dir: Path, systems: dict, receipts: list, remaining) -> bool:
        """Handle at most one pending run() request; True when one was handled.

        The success count lives only in this process. Request and response files are
        untrusted transport: the participant can write anything into its folder.
        """
        pending = sorted(rpc_dir.glob("*.request.json"))
        if not pending:
            return False
        request_path = pending[0]
        request_id = request_path.name[:-len(".request.json")]
        processing = rpc_dir / f"{request_id}.processing.json"
        response = rpc_dir / f"{request_id}.response.json"
        try:
            os.replace(request_path, processing)
            payload = json.loads(_read_regular(processing).decode("utf-8"))
            if (
                not isinstance(payload, dict)
                or payload.get("request_id") != request_id
                or payload.get("node_id") not in systems
                or not isinstance(payload.get("input"), dict)
            ):
                raise ValueError("malformed or unknown system interaction request")
            node_id = payload["node_id"]
            observed = self._observed_system_call(node_id, payload["input"], systems[node_id],
                                                  timeout=max(1, int(remaining)))
            if observed["ok"]:
                receipts.append({
                    "node_id": node_id,
                    "operation": "run",
                    "interface_contract_sha256": _interface_contract_fingerprint(systems[node_id]),
                })
                reply = {"ok": True, "result": observed["result"]}
            else:
                reply = {"ok": False, "error": observed["error"]}
        except (OSError, ValueError, TypeError) as exc:
            reply = {"ok": False, "error": str(exc)}
        finally:
            _remove(processing)
        try:
            _atomic_json_response(response, reply)
        except OSError:
            pass  # the participant removed its own RPC folder; its run() call times out
        return True

    def _observed_system_call(self, node_id: str, input_data: dict, code_dir: Path, timeout) -> dict:
        """Run the system's run(input_data) in its own sandbox and check the result.

        The participant never receives the generated code. The result crosses back as
        JSON, and only this function decides whether the call succeeded.
        """
        pkg = _package_name(node_id)
        marker = f"__HCIP_PARENT_RPC_RESULT_{secrets.token_hex(16)}__"
        runner = (
            "import json\n"
            f"from upstream.{pkg}.system_interface import run\n"
            "with open('rpc_input.json', encoding='utf-8') as _hcip_handle:\n"
            "    _hcip_input = json.load(_hcip_handle)\n"
            "_hcip_result = run(_hcip_input)\n"
            f"print({marker!r} + json.dumps(_hcip_result, ensure_ascii=False, default=str))\n"
        )
        files = {"run.py": runner,
                 "rpc_input.json": json.dumps(input_data, ensure_ascii=False, separators=(",", ":"))}
        result = self._run(files, "run.py", None, {node_id: code_dir}, timeout, collect=False)
        if not result["ran"]:
            return {"ok": False, "error": "system run raised or timed out: "
                    + (result["stderr"] or result["stdout"] or "unknown failure")}
        stdout = result["stdout"]
        index = stdout.rfind(marker)
        if index < 0:
            return {"ok": False, "error": "system run completed without a controller result marker"}
        try:
            value = json.loads(stdout[index + len(marker):].splitlines()[0])
        except (ValueError, IndexError) as exc:
            return {"ok": False, "error": f"system run returned invalid controller JSON: {exc}"}
        semantic_error = _explicit_error_envelope(value)
        if semantic_error:
            return {"ok": False, "error": semantic_error}
        return {"ok": True, "result": value}
