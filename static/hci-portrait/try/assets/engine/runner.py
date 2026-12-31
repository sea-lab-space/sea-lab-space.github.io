"""Runs AI-written programs inside the isolated frame.

run_code() runs one program of an activity as `python <target>` would. The page starts a new Python for
each of these programs.

interact() runs the program of a simulated participant together with the systems that it uses, by
Sandbox.run_participant_script of the released sandbox.py. The participant's program finds only a stand-in
for the system in its folder. At every new call to the system the program stops, the system runs on its
own, and the program starts again with the replies it has so far. Here a Python is kept for the
participants of one study, and every program starts from a clean state in it.
"""
import atexit
import builtins
import io
import json
import os
import random
import shutil
import sys
import traceback
import types
import warnings
from pathlib import Path

SUFFIXES = (".py", ".json", ".md", ".txt", ".csv")     # OUTPUT_SUFFIXES of sandbox.py
LIMIT = 5_000_000                                      # characters kept of what a program prints or writes


class Kept(io.StringIO):
    """What a program prints, up to the limit."""
    def write(self, text):
        return super().write(text) if self.tell() < LIMIT else len(text)


def run_program(work: str, target: str) -> tuple:
    """`python <target>` in the folder `work`: exit code, output, errors. The state of Python is put back."""
    before = dict(env=dict(os.environ), path=list(sys.path), argv=list(sys.argv), main=sys.modules.get("__main__"),
                  streams=(sys.stdin, sys.stdout, sys.stderr), folder=os.getcwd(), filters=list(warnings.filters),
                  names=dict(vars(builtins)))
    names = vars(builtins)
    out, err, code = Kept(), Kept(), 0
    main = types.ModuleType("__main__")
    main.__file__ = f"{work}/{target}"
    try:
        os.chdir(work)
        os.environ.update(HOME=work, TMPDIR=work, PYTHONPATH=work)
        sys.path.insert(0, work)
        sys.argv = [target]
        sys.modules["__main__"] = main
        sys.stdin, sys.stdout, sys.stderr = io.StringIO(), out, err
        random.seed()
        if "numpy" in sys.modules:
            sys.modules["numpy"].random.seed()
        try:
            with open(target, "rb") as f:
                program = compile(f.read(), main.__file__, "exec")
            exec(program, main.__dict__)
        except SystemExit as e:
            if e.code is None or isinstance(e.code, int):
                code = e.code or 0
            else:
                print(e.code, file=err)
                code = 1
        except BaseException as e:
            traceback.print_exception(type(e), e, e.__traceback__.tb_next, file=err)    # without the line of this file
            code = 1
        try:
            atexit._run_exitfuncs()
        except BaseException:
            traceback.print_exc(file=err)
    finally:
        sys.stdin, sys.stdout, sys.stderr = before["streams"]
        os.chdir(before["folder"])
        os.environ.clear()
        os.environ.update(before["env"])
        sys.path[:], sys.argv[:], warnings.filters[:] = before["path"], before["argv"], before["filters"]
        names.update(before["names"])
        for name in [n for n in names if n not in before["names"]]:
            del names[name]
        sys.modules["__main__"] = before["main"]
        for name, module in list(sys.modules.items()):
            if (getattr(module, "__file__", None) or "").startswith(work + "/"):
                del sys.modules[name]
    return code, out.getvalue(), err.getvalue()


def run_code(target: str, given: str) -> str:
    """The program `target` in /work. `given` is what the page put there, as JSON."""
    before, room = json.loads(given), LIMIT
    code, out, err = run_program("/work", target)
    written = {}
    for path in sorted(Path("/work").rglob("*")):
        rel = path.relative_to("/work").as_posix()
        if path.suffix.lower() not in SUFFIXES or path.is_symlink() or not path.is_file() or path.stat().st_size > room:
            continue
        text = path.read_text(encoding="utf-8", errors="replace")
        if before.get(rel) != text:
            written[rel] = text
            room -= len(text)
    return json.dumps({"returncode": code, "stdout": out, "stderr": err, "files": written})


# ---------------------------------------------------------------- participants who use a system

PROXY = '''\
import json as _hcip_json
from pathlib import Path as _HcipPath
_HCIP_NODE_ID = {node!r}
_HCIP_RPC_DIR = _HcipPath(__file__).resolve().parents[2] / {folder!r}
_HCIP_SAFE_DESCRIPTION = _hcip_json.loads({safe!r})
def describe():
    return dict(_HCIP_SAFE_DESCRIPTION)
def run(input_data):
    if not isinstance(input_data, dict):
        raise TypeError('run(input_data) requires a dictionary')
    _given = _hcip_json.loads(_hcip_json.dumps(input_data, ensure_ascii=False))
    _replies = _hcip_json.loads((_HCIP_RPC_DIR / 'replies.json').read_text(encoding='utf-8'))
    _count = _HCIP_RPC_DIR / 'count.txt'
    _n = int(_count.read_text()) if _count.exists() else 0
    if _n >= len(_replies) or _replies[_n]['node_id'] != _HCIP_NODE_ID or _replies[_n]['input'] != _given:
        (_HCIP_RPC_DIR / f'{{_n}}.request.json').write_text(_hcip_json.dumps(
            {{'request_id': str(_n), 'node_id': _HCIP_NODE_ID, 'input': _given}}, ensure_ascii=False), encoding='utf-8')
        raise SystemExit('waiting for the system')
    _count.write_text(str(_n + 1))
    _reply = _replies[_n]['reply']
    if _reply.get('ok') is not True:
        raise RuntimeError(str(_reply.get('error') or
                               'system interaction failed'))
    _result = _reply.get('result')
    if not isinstance(_result, dict):
        raise RuntimeError('system interaction returned a non-object')
    return _result
'''


def interact(text: str) -> str:
    """One program of a participant: {"script", "seconds", "systems": {activity: {file: content}}}."""
    import sandbox

    class Here(sandbox.Sandbox):
        """The released sandbox, with programs that run in this Python instead of a new process."""
        def __init__(self, timeout):
            self.kind, self.timeout, self.deny_roots, self.python, self._ready = "browser", timeout, [], None, True
            self._root = Path("/runs")
            self._root.mkdir(exist_ok=True)
            self._root_real = "/runs"

        def close(self):
            pass

        def _execute(self, base, target, timeout, extra_deny=(), service=None):
            work = base / "work"
            if service is None:
                return *run_program(str(work), target), False
            rpc, replies = work / sandbox.RPC_DIR_NAME, []
            while True:
                (rpc / "replies.json").write_text(json.dumps(replies, ensure_ascii=False), encoding="utf-8")
                result = run_program(str(work), target)
                pending = sorted(rpc.glob("*.request.json"))
                if not pending:
                    return *result, False
                request = json.loads(pending[0].read_text(encoding="utf-8"))
                service(timeout)
                reply = rpc / pending[0].name.replace(".request.json", ".response.json")
                replies = replies[:int(request["request_id"])] + [
                    {**request, "reply": json.loads(reply.read_text(encoding="utf-8"))}]
                for p in rpc.iterdir():
                    p.unlink()

    sandbox._participant_rpc_proxy = lambda node, safe, wait: PROXY.format(
        node=str(node), folder=sandbox.RPC_DIR_NAME, safe=json.dumps(safe, ensure_ascii=False))
    given = json.loads(text)
    systems = Path("/" + os.urandom(16).hex())      # a folder that the participant's program does not know
    try:
        for node, files in given["systems"].items():
            for rel, content in files.items():
                path = systems / node / rel
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(content, encoding="utf-8")
        result = Here(given["seconds"]).run_participant_script(given["script"], {n: systems / n for n in given["systems"]})
    finally:
        shutil.rmtree(systems, ignore_errors=True)
    return json.dumps(result, ensure_ascii=False)
