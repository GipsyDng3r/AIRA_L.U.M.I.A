"""Exécuteur de commandes du terminal isolé (bibliothèque standard uniquement).

Il tourne dans un conteneur sans réseau externe, sans privilèges et en lecture seule. Une commande à la fois :
le dossier est recréé et tout processus restant est tué avant la suivante.
"""

import base64
import hmac
import json
import os
import shutil
import signal
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

TOKEN = os.environ.get("SANDBOX_TOKEN", "")
# Les commandes tournent sous un autre compte que ce serveur : elles ne peuvent lire ni son jeton
# (/proc/1/environ) ni sa mémoire, et ne peuvent pas l'arrêter.
RUNNER = 10001
ROOT = Path("/work")
MAX_OUTPUT = 100_000
MAX_FILES = 40 * 1024 * 1024
LOCK = threading.Lock()


def kill_everything() -> None:
    """PID 1 du conteneur : tue tous les autres processus, même détachés de leur groupe."""
    if os.getpid() != 1:
        return
    for _ in range(20):
        try:
            os.kill(-1, signal.SIGKILL)
        except ProcessLookupError:
            return
        try:
            while os.waitpid(-1, os.WNOHANG)[0]:
                pass
        except ChildProcessError:
            return
        time.sleep(0.05)


def clean() -> None:
    """Rien ne doit passer d'une commande à la suivante, /tmp compris."""
    for p in [*ROOT.iterdir(), *Path("/tmp").iterdir()]:  # noqa: S108
        shutil.rmtree(p, ignore_errors=True) if p.is_dir() and not p.is_symlink() else p.unlink(missing_ok=True)


def inside(name: str) -> Path:
    path = (ROOT / name).resolve()
    if not path.is_relative_to(ROOT) or path == ROOT:
        raise ValueError("chemin invalide")
    return path


def run(command: str, files: dict[str, str], timeout: int) -> dict[str, object]:
    clean()
    before: dict[str, bytes] = {}
    for name, content in files.items():
        path, data = inside(name), base64.b64decode(content)
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
        before[name] = data
    for p in [ROOT, *ROOT.rglob("*")]:
        os.chown(p, RUNNER, RUNNER)
    env = {"PATH": "/usr/local/bin:/usr/bin:/bin", "HOME": "/work", "LANG": "C.UTF-8", "PYTHONDONTWRITEBYTECODE": "1"}
    out_path, err_path = Path("/tmp/out"), Path("/tmp/err")  # noqa: S108
    with out_path.open("wb") as out, err_path.open("wb") as err:
        proc = subprocess.Popen(  # noqa: S603
            ["/bin/sh", "-c", command], cwd=ROOT, env=env, stdin=subprocess.DEVNULL, stdout=out, stderr=err,
            start_new_session=True, user=RUNNER, group=RUNNER, extra_groups=[], umask=0o077,
        )  # fmt: skip
        try:
            code = proc.wait(timeout)
        except subprocess.TimeoutExpired:
            code = 124
            err.write(f"\nDélai de {timeout} s dépassé.".encode())
        finally:
            kill_everything()
    after, total = {}, 0
    for p in sorted(ROOT.rglob("*")):
        if p.is_file() and not p.is_symlink():
            total += p.stat().st_size
            if total > MAX_FILES:
                break
            after[str(p.relative_to(ROOT))] = p.read_bytes()
    result = {
        "exit_code": code,
        "stdout": out_path.open("rb").read(MAX_OUTPUT).decode(errors="replace"),
        "stderr": err_path.open("rb").read(MAX_OUTPUT).decode(errors="replace"),
        "files": {n: base64.b64encode(d).decode() for n, d in after.items() if before.get(n) != d},
        "deleted": [n for n in before if n not in after] if total <= MAX_FILES else [],
    }
    clean()
    return result


class Handler(BaseHTTPRequestHandler):
    def reply(self, status: int, body: dict[str, object]) -> None:
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:
        self.reply(200, {"status": "ok"})

    def do_POST(self) -> None:
        given = self.headers.get("Authorization", "").removeprefix("Bearer ")
        if not TOKEN or not hmac.compare_digest(given.encode(), TOKEN.encode()):
            return self.reply(401, {"error": "non autorisé"})
        length = int(self.headers.get("Content-Length", 0))
        if self.path != "/run" or length > 60 * 1024 * 1024:
            return self.reply(400, {"error": "requête invalide"})
        try:
            body = json.loads(self.rfile.read(length))
            with LOCK:
                result = run(str(body["command"]), dict(body["files"]), max(1, min(int(body["timeout"]), 120)))
        except (ValueError, KeyError, TypeError):
            return self.reply(400, {"error": "requête invalide"})
        except OSError:
            return self.reply(500, {"error": "échec d'exécution"})
        self.reply(200, result)

    def log_message(self, *_: object) -> None:
        """Aucun journal : les commandes sont du contenu utilisateur."""


if __name__ == "__main__":
    if not TOKEN:
        raise SystemExit("SANDBOX_TOKEN est obligatoire")
    ThreadingHTTPServer(("0.0.0.0", 9000), Handler).serve_forever()  # noqa: S104
