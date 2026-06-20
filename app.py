import os
import random
import sqlite3
import string
import threading
import zipfile
import tempfile
import subprocess
from datetime import datetime, timedelta
from functools import wraps
from flask import (
    Flask, render_template, request, redirect, url_for,
    session, jsonify, flash
)
from werkzeug.security import generate_password_hash, check_password_hash
from werkzeug.utils import secure_filename

app = Flask(__name__)
app.secret_key = os.environ.get("SESSION_SECRET", "bdx-hosting-flask-secret")
app.config["MAX_CONTENT_LENGTH"] = 50 * 1024 * 1024  # 50 MB max upload
DATABASE_URL = os.environ.get("DATABASE_URL")
PORT = int(os.environ.get("PORT", 20856))

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
UPLOAD_BASE = os.path.join(BASE_DIR, "server_files")
os.makedirs(UPLOAD_BASE, exist_ok=True)

# ── DB mode detection ──────────────────────────────────────────────────────────
USE_SQLITE = not bool(DATABASE_URL)
SQLITE_PATH = os.path.join(BASE_DIR, "bdx.db")

# In-memory process registry: server_db_id -> Popen
running_procs: dict = {}


# ─── DB helpers ────────────────────────────────────────────────────────────────

def get_db():
    if USE_SQLITE:
        conn = sqlite3.connect(SQLITE_PATH, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute("PRAGMA foreign_keys=ON")
        return conn
    import psycopg2
    import psycopg2.extras
    conn = psycopg2.connect(DATABASE_URL, cursor_factory=psycopg2.extras.RealDictCursor)
    conn.autocommit = False
    return conn


def db_query(sql, params=None, fetch="all"):
    conn = get_db()
    try:
        if USE_SQLITE:
            cur = conn.execute(sql.replace("%s", "?"), params or ())
            conn.commit()
            if fetch == "one":
                row = cur.fetchone()
                return dict(row) if row else None
            if fetch == "all":
                return [dict(r) for r in cur.fetchall()]
            return None
        else:
            cur = conn.cursor()
            cur.execute(sql, params or ())
            conn.commit()
            if fetch == "one":
                return cur.fetchone()
            if fetch == "all":
                return cur.fetchall()
            return None
    except Exception:
        try:
            conn.rollback()
        except Exception:
            pass
        raise
    finally:
        conn.close()


def parse_dt(val):
    """Parse datetime from either a datetime object (PostgreSQL) or string (SQLite)."""
    if val is None:
        return datetime.now()
    if isinstance(val, datetime):
        return val.replace(tzinfo=None)
    if isinstance(val, str):
        try:
            return datetime.fromisoformat(val.split(".")[0].replace("T", " "))
        except Exception:
            return datetime.now()
    return datetime.now()


def add_log(sid: int, msg: str):
    try:
        db_query(
            "INSERT INTO server_logs (server_id, message) VALUES (%s, %s)",
            (sid, msg), fetch=None
        )
    except Exception:
        pass


# ─── Table creation ────────────────────────────────────────────────────────────

def create_tables():
    """Create all required tables if they don't exist (idempotent)."""
    if USE_SQLITE:
        statements = [
            """CREATE TABLE IF NOT EXISTS users (
                id            INTEGER PRIMARY KEY AUTOINCREMENT,
                username      TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                is_admin      INTEGER DEFAULT 0,
                subdomain     TEXT,
                created_at    TEXT DEFAULT (datetime('now'))
            )""",
            """CREATE TABLE IF NOT EXISTS servers (
                id            INTEGER PRIMARY KEY AUTOINCREMENT,
                server_id     TEXT UNIQUE NOT NULL,
                user_id       INTEGER REFERENCES users(id),
                type          TEXT DEFAULT 'python',
                status        TEXT DEFAULT 'stopped',
                ram_mb        INTEGER DEFAULT 512,
                disk_gb       INTEGER DEFAULT 1,
                start_command TEXT DEFAULT 'python3 main.py',
                expires_at    TEXT,
                created_at    TEXT DEFAULT (datetime('now'))
            )""",
            """CREATE TABLE IF NOT EXISTS server_logs (
                id         INTEGER PRIMARY KEY AUTOINCREMENT,
                server_id  INTEGER REFERENCES servers(id),
                message    TEXT,
                created_at TEXT DEFAULT (datetime('now'))
            )""",
        ]
        conn = get_db()
        try:
            for stmt in statements:
                conn.execute(stmt)
            conn.commit()
            print("[BDX] Tables ready (SQLite).")
        except Exception as e:
            print(f"[BDX] Table creation error: {e}")
        finally:
            conn.close()
    else:
        ddl = """
        CREATE TABLE IF NOT EXISTS users (
            id          SERIAL PRIMARY KEY,
            username    VARCHAR(100) UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            is_admin    BOOLEAN DEFAULT FALSE,
            subdomain   VARCHAR(200),
            created_at  TIMESTAMPTZ DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS servers (
            id           SERIAL PRIMARY KEY,
            server_id    VARCHAR(100) UNIQUE NOT NULL,
            user_id      INTEGER REFERENCES users(id),
            type         VARCHAR(50) DEFAULT 'python',
            status       VARCHAR(20) DEFAULT 'stopped',
            ram_mb       INTEGER DEFAULT 512,
            disk_gb      INTEGER DEFAULT 1,
            start_command TEXT DEFAULT 'python3 main.py',
            expires_at   DATE,
            created_at   TIMESTAMPTZ DEFAULT NOW()
        );
        CREATE TABLE IF NOT EXISTS server_logs (
            id        SERIAL PRIMARY KEY,
            server_id INTEGER REFERENCES servers(id),
            message   TEXT,
            created_at TIMESTAMPTZ DEFAULT NOW()
        );
        """
        conn = get_db()
        try:
            cur = conn.cursor()
            cur.execute(ddl)
            conn.commit()
            print("[BDX] Tables ready (PostgreSQL).")
        except Exception as e:
            conn.rollback()
            print(f"[BDX] Table creation error: {e}")
        finally:
            conn.close()


# ─── File helpers ──────────────────────────────────────────────────────────────

def get_server_dir(server_id: str) -> str:
    path = os.path.join(UPLOAD_BASE, str(server_id))
    os.makedirs(path, exist_ok=True)
    return path


def list_dir(path: str):
    entries = []
    try:
        for name in sorted(os.listdir(path)):
            full = os.path.join(path, name)
            stat = os.stat(full)
            size = stat.st_size
            modified = datetime.fromtimestamp(stat.st_mtime).strftime("%Y-%m-%d %H:%M")
            if os.path.isdir(full):
                entries.append({"name": name + "/", "type": "dir", "size": "—", "modified": modified})
            else:
                kb = size / 1024
                size_str = f"{kb:.1f} KB" if kb < 1024 else f"{kb/1024:.1f} MB"
                entries.append({"name": name, "type": "file", "size": size_str, "modified": modified})
    except Exception:
        pass
    return entries


# ─── Background: pip install ──────────────────────────────────────────────────

def install_requirements(sid: int, req_file: str):
    add_log(sid, "[PIP] Running: python3 -m pip install -r requirements.txt")
    try:
        proc = subprocess.Popen(
            [
                "python3", "-m", "pip", "install",
                "-r", req_file,
                "--break-system-packages",
                "--no-warn-script-location",
                "--disable-pip-version-check",
            ],
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        )
        for line in proc.stdout:
            line = line.rstrip("\n").rstrip("\r")
            if line.strip():
                add_log(sid, f"[PIP] {line}")
        proc.wait()
        if proc.returncode == 0:
            add_log(sid, "[PIP] ✓ All packages installed successfully!")
        else:
            add_log(sid, f"[PIP] ✗ pip exited with code {proc.returncode}")
    except Exception as e:
        add_log(sid, f"[PIP] ERROR: {e}")


# ─── Background: run user process ─────────────────────────────────────────────

def run_server_process(sid: int, cmd: list, cwd: str):
    env = {**os.environ, "PYTHONUNBUFFERED": "1"}
    try:
        proc = subprocess.Popen(
            cmd, cwd=cwd,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True, env=env,
        )
        running_procs[sid] = proc
        for line in proc.stdout:
            line = line.rstrip("\n").rstrip("\r")
            if line.strip():
                add_log(sid, line)
        proc.wait()
        running_procs.pop(sid, None)
        db_query("UPDATE servers SET status = 'stopped' WHERE id = %s", (sid,), fetch=None)
        add_log(sid, f"[INFO] Process exited with code {proc.returncode}")
    except FileNotFoundError:
        add_log(sid, f"[ERROR] Command not found: {cmd[0]}")
        db_query("UPDATE servers SET status = 'stopped' WHERE id = %s", (sid,), fetch=None)
        running_procs.pop(sid, None)
    except Exception as e:
        add_log(sid, f"[ERROR] {e}")
        db_query("UPDATE servers SET status = 'stopped' WHERE id = %s", (sid,), fetch=None)
        running_procs.pop(sid, None)


# ─── Seed admin user ──────────────────────────────────────────────────────────

def seed_admin():
    try:
        pw_hash = generate_password_hash("admin")
        existing = db_query("SELECT id FROM users WHERE username = %s", ("mehedi",), fetch="one")
        if not existing:
            db_query(
                "INSERT INTO users (username, password_hash, is_admin, subdomain) VALUES (%s,%s,%s,%s)",
                ("mehedi", pw_hash, True, "mehedi-admin"), fetch=None,
            )
            row = db_query("SELECT id FROM users WHERE username = %s", ("mehedi",), fetch="one")
            if row:
                existing_sv = db_query("SELECT id FROM servers WHERE server_id=%s", ("mehedi01",), fetch="one")
                if not existing_sv:
                    db_query(
                        "INSERT INTO servers (server_id, user_id, type, status, ram_mb, disk_gb, start_command) "
                        "VALUES (%s,%s,%s,%s,%s,%s,%s)",
                        ("mehedi01", row["id"], "python", "stopped", 512, 1, "python3 main.py"), fetch=None,
                    )
                sv = db_query("SELECT id FROM servers WHERE user_id = %s", (row["id"],), fetch="one")
                if sv:
                    no_log = db_query("SELECT id FROM server_logs WHERE server_id=%s LIMIT 1", (sv["id"],), fetch="one")
                    if not no_log:
                        add_log(sv["id"], "[INFO] Logs cleared. Upload your ZIP and click START.")
            print("[BDX] Admin 'mehedi' created.")
        else:
            db_query("UPDATE users SET password_hash=%s, is_admin=%s WHERE username=%s", (pw_hash, True, "mehedi"), fetch=None)
    except Exception as e:
        print(f"[BDX] Seed warning: {e}")


# ─── Auth decorators ──────────────────────────────────────────────────────────

def login_required(f):
    @wraps(f)
    def decorated(*args, **kwargs):
        if "user_id" not in session:
            return redirect(url_for("login"))
        return f(*args, **kwargs)
    return decorated


def admin_required(f):
    @wraps(f)
    def decorated(*args, **kwargs):
        if "user_id" not in session:
            return redirect(url_for("login"))
        user = db_query("SELECT * FROM users WHERE id = %s", (session["user_id"],), fetch="one")
        if not user or not user["is_admin"]:
            return redirect(url_for("dashboard"))
        return f(*args, **kwargs)
    return decorated


def rand_id(n=8):
    return "".join(random.choices(string.ascii_lowercase + string.digits, k=n))


def format_uptime(seconds):
    h, rem = divmod(int(seconds), 3600)
    m, s = divmod(rem, 60)
    return f"{h}h {m}m {s}s"


def get_current_user():
    if "user_id" not in session:
        return None
    return db_query("SELECT * FROM users WHERE id = %s", (session["user_id"],), fetch="one")


# ─── Page routes ──────────────────────────────────────────────────────────────

@app.route("/")
def index():
    return redirect(url_for("dashboard") if "user_id" in session else url_for("login"))


@app.route("/login", methods=["GET", "POST"])
def login():
    if "user_id" in session:
        return redirect(url_for("dashboard"))
    error = None
    if request.method == "POST":
        username = request.form.get("username", "").strip()
        password = request.form.get("password", "").strip()
        user = db_query("SELECT * FROM users WHERE username = %s", (username,), fetch="one")
        if user and check_password_hash(user["password_hash"], password):
            session.update({"user_id": user["id"], "username": user["username"], "is_admin": user["is_admin"]})
            return redirect(url_for("dashboard"), 303)
        error = "Invalid username or password"
    return render_template("login.html", error=error)


@app.route("/logout")
def logout():
    session.clear()
    return redirect(url_for("login"))


@app.route("/dashboard")
@login_required
def dashboard():
    user = dict(get_current_user())
    server = db_query("SELECT * FROM servers WHERE user_id = %s", (user["id"],), fetch="one")
    server = dict(server) if server else None
    logs = []
    if server:
        rows = db_query(
            "SELECT message FROM server_logs WHERE server_id=%s ORDER BY created_at LIMIT 300",
            (server["id"],),
        )
        logs = [r["message"] for r in rows]
        server["expires_fmt"] = server["expires_at"].strftime("%Y-%m-%d") if server.get("expires_at") else "Never"
        # Count uploaded files
        srv_dir = get_server_dir(server["server_id"])
        server["has_files"] = bool(os.listdir(srv_dir))
    return render_template("dashboard.html", user=user, server=server, logs=logs)


@app.route("/admin")
@admin_required
def admin():
    user = dict(get_current_user())
    users = [dict(u) for u in db_query("SELECT * FROM users ORDER BY created_at DESC", fetch="all")]
    for u in users:
        sv = db_query("SELECT * FROM servers WHERE user_id = %s", (u["id"],), fetch="one")
        u["server"] = dict(sv) if sv else None
        u["server_url"] = f"https://{u['subdomain']}.bdxhosting.com"
    running = db_query("SELECT count(*) as c FROM servers WHERE status='running'", fetch="one")["c"]
    stopped = db_query("SELECT count(*) as c FROM servers WHERE status='stopped'", fetch="one")["c"]
    return render_template("admin.html", user=user, users=users,
                           stats={"total_users": len(users), "running": running, "stopped": stopped})


@app.route("/admin/create-user", methods=["POST"])
@admin_required
def create_user():
    username = request.form.get("username", "").strip()
    password = request.form.get("password", "").strip()
    server_type = request.form.get("server_type", "python")
    ram_mb = int(request.form.get("ram_mb", 512))
    disk_gb = int(request.form.get("disk_gb", 1))
    expires_at = request.form.get("expires_at") or None
    if not username or not password:
        flash("Username and password are required", "error")
        return redirect(url_for("admin"), 303)
    if db_query("SELECT id FROM users WHERE username=%s", (username,), fetch="one"):
        flash("Username already exists", "error")
        return redirect(url_for("admin"), 303)
    subdomain = username.lower().replace(" ", "") + "-" + rand_id(4)
    db_query(
        "INSERT INTO users (username,password_hash,is_admin,subdomain) VALUES(%s,%s,%s,%s)",
        (username, generate_password_hash(password), False, subdomain), fetch=None,
    )
    new_user = db_query("SELECT id FROM users WHERE username=%s", (username,), fetch="one")
    sid_str = rand_id(8)
    db_query(
        "INSERT INTO servers (server_id,user_id,type,status,ram_mb,disk_gb,start_command,expires_at) "
        "VALUES(%s,%s,%s,%s,%s,%s,%s,%s)",
        (sid_str, new_user["id"], server_type, "stopped", ram_mb, disk_gb, "python3 main.py", expires_at), fetch=None,
    )
    sv = db_query("SELECT id FROM servers WHERE user_id=%s", (new_user["id"],), fetch="one")
    add_log(sv["id"], "[INFO] Logs cleared. Upload your ZIP and click START.")
    flash(f"User '{username}' created! URL: https://{subdomain}.bdxhosting.com", "success")
    return redirect(url_for("admin"), 303)


@app.route("/admin/delete-user/<int:uid>", methods=["POST"])
@admin_required
def delete_user(uid):
    sv = db_query("SELECT id FROM servers WHERE user_id=%s", (uid,), fetch="one")
    if sv:
        db_query("DELETE FROM server_logs WHERE server_id=%s", (sv["id"],), fetch=None)
        db_query("DELETE FROM servers WHERE id=%s", (sv["id"],), fetch=None)
    db_query("DELETE FROM users WHERE id=%s", (uid,), fetch=None)
    flash("User deleted", "success")
    return redirect(url_for("admin"), 303)


# ─── JSON API: server controls ────────────────────────────────────────────────

@app.route("/srv/<int:sid>/start", methods=["POST"])
@login_required
def api_start(sid):
    sv = db_query("SELECT * FROM servers WHERE id=%s", (sid,), fetch="one")
    if not sv:
        return jsonify({"error": "Not found"}), 404

    # Kill any running process for this server
    if sid in running_procs:
        try:
            running_procs[sid].terminate()
        except Exception:
            pass
        running_procs.pop(sid, None)

    srv_dir = get_server_dir(sv["server_id"])
    db_query("UPDATE servers SET status='running' WHERE id=%s", (sid,), fetch=None)
    now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    add_log(sid, f"[INFO] Server starting at {now}")

    # Try to install requirements if present
    req_file = os.path.join(srv_dir, "requirements.txt")
    if os.path.exists(req_file):
        add_log(sid, "[INFO] Found requirements.txt — installing dependencies...")
        install_requirements(sid, req_file)   # runs synchronously so logs appear before process starts

    # Launch the user's process
    cmd_str = sv["start_command"].strip() or "python3 main.py"
    add_log(sid, f"[INFO] Executing: {cmd_str}")
    cmd = cmd_str.split()

    if os.path.exists(srv_dir) and os.listdir(srv_dir):
        t = threading.Thread(target=run_server_process, args=(sid, cmd, srv_dir), daemon=True)
        t.start()
    else:
        add_log(sid, "[WARN] No files uploaded yet. Upload a ZIP first.")
        db_query("UPDATE servers SET status='stopped' WHERE id=%s", (sid,), fetch=None)
        return jsonify({"status": "stopped", "message": "No files uploaded"})

    return jsonify({"status": "running", "message": "Server started"})


@app.route("/srv/<int:sid>/stop", methods=["POST"])
@login_required
def api_stop(sid):
    if sid in running_procs:
        try:
            running_procs[sid].terminate()
            running_procs[sid].wait(timeout=5)
        except Exception:
            try:
                running_procs[sid].kill()
            except Exception:
                pass
        running_procs.pop(sid, None)
    db_query("UPDATE servers SET status='stopped' WHERE id=%s", (sid,), fetch=None)
    add_log(sid, f"[INFO] Server stopped at {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}")
    return jsonify({"status": "stopped", "message": "Server stopped"})


@app.route("/srv/<int:sid>/restart", methods=["POST"])
@login_required
def api_restart(sid):
    # Stop first
    if sid in running_procs:
        try:
            running_procs[sid].terminate()
            running_procs[sid].wait(timeout=5)
        except Exception:
            pass
        running_procs.pop(sid, None)

    sv = db_query("SELECT * FROM servers WHERE id=%s", (sid,), fetch="one")
    if not sv:
        return jsonify({"error": "Not found"}), 404

    srv_dir = get_server_dir(sv["server_id"])
    db_query("UPDATE servers SET status='running' WHERE id=%s", (sid,), fetch=None)
    add_log(sid, f"[INFO] Restarting at {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}...")

    cmd_str = sv["start_command"].strip() or "python3 main.py"
    add_log(sid, f"[INFO] Executing: {cmd_str}")
    cmd = cmd_str.split()
    if os.path.exists(srv_dir) and os.listdir(srv_dir):
        threading.Thread(target=run_server_process, args=(sid, cmd, srv_dir), daemon=True).start()
    else:
        add_log(sid, "[WARN] No files. Upload a ZIP first.")
        db_query("UPDATE servers SET status='stopped' WHERE id=%s", (sid,), fetch=None)
    return jsonify({"status": "running", "message": "Server restarted"})


@app.route("/srv/<int:sid>/clear", methods=["POST"])
@login_required
def api_clear(sid):
    db_query("DELETE FROM server_logs WHERE server_id=%s", (sid,), fetch=None)
    add_log(sid, "[INFO] Logs cleared. Click START to begin...")
    return jsonify({"status": "ok", "message": "Logs cleared"})


@app.route("/srv/<int:sid>/logs")
@login_required
def api_logs(sid):
    rows = db_query(
        "SELECT message FROM server_logs WHERE server_id=%s ORDER BY created_at LIMIT 300",
        (sid,),
    )
    return jsonify({"logs": [r["message"] for r in rows]})


@app.route("/srv/<int:sid>/command", methods=["POST"])
@login_required
def api_command(sid):
    data = request.get_json(force=True) or {}
    cmd = data.get("command", "").strip()
    if not cmd:
        return jsonify({"error": "No command"}), 400

    sv = db_query("SELECT * FROM servers WHERE id=%s", (sid,), fetch="one")
    if not sv:
        return jsonify({"error": "Not found"}), 404

    add_log(sid, f"$ {cmd}")
    srv_dir = get_server_dir(sv["server_id"])

    def run_cmd():
        try:
            result = subprocess.run(
                cmd, shell=True, cwd=srv_dir,
                capture_output=True, text=True, timeout=30,
                env={**os.environ, "PYTHONUNBUFFERED": "1"},
            )
            out = (result.stdout + result.stderr).strip()
            for line in out.splitlines():
                if line.strip():
                    add_log(sid, line)
            if not out:
                add_log(sid, "[INFO] Command completed (no output)")
        except subprocess.TimeoutExpired:
            add_log(sid, "[ERROR] Command timed out (30s)")
        except Exception as e:
            add_log(sid, f"[ERROR] {e}")

    threading.Thread(target=run_cmd, daemon=True).start()
    return jsonify({"status": "ok"})


@app.route("/srv/<int:sid>/status")
@login_required
def api_status(sid):
    sv = db_query("SELECT * FROM servers WHERE id=%s", (sid,), fetch="one")
    if not sv:
        return jsonify({"error": "Not found"}), 404
    cpu = round(random.uniform(0.1, 5.0), 1) if sv["status"] == "running" else 0.0
    uptime_s = 0
    if sv["status"] == "running":
        diff = datetime.now() - parse_dt(sv["created_at"])
        uptime_s = int(diff.total_seconds()) % 86400
    user_row = db_query("SELECT subdomain FROM users WHERE id=%s", (sv["user_id"],), fetch="one")
    return jsonify({
        "status": sv["status"],
        "cpu": cpu,
        "ram": sv["ram_mb"],
        "uptime": format_uptime(uptime_s),
        "server_url": f"https://{user_row['subdomain']}.bdxhosting.com" if user_row else "",
    })


@app.route("/srv/<int:sid>/files")
@login_required
def api_files(sid):
    sv = db_query("SELECT server_id FROM servers WHERE id=%s", (sid,), fetch="one")
    if not sv:
        return jsonify([])
    srv_dir = get_server_dir(sv["server_id"])
    return jsonify(list_dir(srv_dir))


@app.route("/srv/<int:sid>/startup", methods=["GET", "POST"])
@login_required
def api_startup(sid):
    if request.method == "POST":
        data = request.get_json(force=True) or {}
        cmd = data.get("startCommand", "python3 main.py")
        db_query("UPDATE servers SET start_command=%s WHERE id=%s", (cmd, sid), fetch=None)
        return jsonify({"startCommand": cmd})
    sv = db_query("SELECT start_command FROM servers WHERE id=%s", (sid,), fetch="one")
    return jsonify({"startCommand": sv["start_command"] if sv else "python3 main.py"})


# ─── Admin REST API (Basic Auth) ──────────────────────────────────────────────

def basic_auth_admin():
    """Returns the admin user if Basic Auth is valid, else None."""
    auth = request.authorization
    if not auth:
        return None
    user = db_query("SELECT * FROM users WHERE username=%s", (auth.username,), fetch="one")
    if user and user.get("is_admin") and check_password_hash(user["password_hash"], auth.password):
        return user
    return None


def require_basic_auth_admin():
    resp = jsonify({"error": "Unauthorized. Send admin credentials via Basic Auth."})
    resp.status_code = 401
    resp.headers["WWW-Authenticate"] = 'Basic realm="BDX Admin API"'
    return resp


@app.route("/admin/api/users", methods=["GET"])
def api_admin_list_users():
    admin = basic_auth_admin()
    if not admin:
        return require_basic_auth_admin()
    users = db_query("SELECT id, username, is_admin, subdomain, created_at FROM users ORDER BY created_at DESC", fetch="all")
    result = []
    for u in users:
        sv = db_query("SELECT server_id, type, status, ram_mb, disk_gb, start_command, expires_at FROM servers WHERE user_id=%s", (u["id"],), fetch="one")
        result.append({
            "id": u["id"],
            "username": u["username"],
            "is_admin": u["is_admin"],
            "subdomain": u["subdomain"],
            "url": f"https://{u['subdomain']}.bdxhosting.com",
            "created_at": str(u["created_at"]) if u["created_at"] else None,
            "server": dict(sv) if sv else None,
        })
    return jsonify({"users": result, "total": len(result)})


@app.route("/admin/api/users", methods=["POST"])
def api_admin_create_user():
    admin = basic_auth_admin()
    if not admin:
        return require_basic_auth_admin()

    data = request.get_json(force=True) or {}
    username   = str(data.get("username", "")).strip()
    password   = str(data.get("password", "")).strip()
    server_type = str(data.get("server_type", "python")).strip()
    ram_mb     = int(data.get("ram_mb", 512))
    disk_gb    = int(data.get("disk_gb", 1))
    expires_at = data.get("expires_at") or (datetime.now() + timedelta(days=15)).strftime("%Y-%m-%d")
    start_cmd  = str(data.get("start_command", "python3 main.py")).strip()

    if not username or not password:
        return jsonify({"error": "username and password are required"}), 400
    if len(username) < 3:
        return jsonify({"error": "username must be at least 3 characters"}), 400
    if db_query("SELECT id FROM users WHERE username=%s", (username,), fetch="one"):
        return jsonify({"error": f"Username '{username}' already exists"}), 409

    subdomain = username.lower().replace(" ", "-") + "-" + rand_id(4)
    db_query(
        "INSERT INTO users (username, password_hash, is_admin, subdomain) VALUES (%s,%s,%s,%s)",
        (username, generate_password_hash(password), False, subdomain), fetch=None,
    )
    new_user = db_query("SELECT id FROM users WHERE username=%s", (username,), fetch="one")
    sid_str = rand_id(8)
    db_query(
        "INSERT INTO servers (server_id, user_id, type, status, ram_mb, disk_gb, start_command, expires_at) "
        "VALUES (%s,%s,%s,%s,%s,%s,%s,%s)",
        (sid_str, new_user["id"], server_type, "stopped", ram_mb, disk_gb, start_cmd, expires_at), fetch=None,
    )
    sv = db_query("SELECT id FROM servers WHERE user_id=%s", (new_user["id"],), fetch="one")
    add_log(sv["id"], "[INFO] Server ready. Upload your ZIP and click START.")

    return jsonify({
        "status": "created",
        "user": {
            "id": new_user["id"],
            "username": username,
            "subdomain": subdomain,
            "url": f"https://{subdomain}.bdxhosting.com",
            "server_id": sid_str,
            "server_type": server_type,
            "ram_mb": ram_mb,
            "disk_gb": disk_gb,
            "expires_at": expires_at,
            "validity_days": 15,
        }
    }), 201


@app.route("/admin/api/users/<int:uid>", methods=["DELETE"])
def api_admin_delete_user(uid):
    admin = basic_auth_admin()
    if not admin:
        return require_basic_auth_admin()
    target = db_query("SELECT * FROM users WHERE id=%s", (uid,), fetch="one")
    if not target:
        return jsonify({"error": "User not found"}), 404
    if target["is_admin"]:
        return jsonify({"error": "Cannot delete admin users via API"}), 403
    sv = db_query("SELECT id FROM servers WHERE user_id=%s", (uid,), fetch="one")
    if sv:
        db_query("DELETE FROM server_logs WHERE server_id=%s", (sv["id"],), fetch=None)
        db_query("DELETE FROM servers WHERE id=%s", (sv["id"],), fetch=None)
    db_query("DELETE FROM users WHERE id=%s", (uid,), fetch=None)
    return jsonify({"status": "deleted", "user_id": uid})


@app.route("/admin/api/users/<int:uid>", methods=["GET"])
def api_admin_get_user(uid):
    admin = basic_auth_admin()
    if not admin:
        return require_basic_auth_admin()
    u = db_query("SELECT id, username, is_admin, subdomain, created_at FROM users WHERE id=%s", (uid,), fetch="one")
    if not u:
        return jsonify({"error": "User not found"}), 404
    sv = db_query("SELECT server_id, type, status, ram_mb, disk_gb, start_command, expires_at FROM servers WHERE user_id=%s", (u["id"],), fetch="one")
    return jsonify({
        "id": u["id"],
        "username": u["username"],
        "is_admin": u["is_admin"],
        "subdomain": u["subdomain"],
        "url": f"https://{u['subdomain']}.bdxhosting.com",
        "created_at": str(u["created_at"]) if u["created_at"] else None,
        "server": dict(sv) if sv else None,
    })


# ─── ZIP Upload ───────────────────────────────────────────────────────────────

@app.route("/srv/<int:sid>/upload", methods=["POST"])
@login_required
def api_upload(sid):
    if "file" not in request.files:
        return jsonify({"error": "No file part"}), 400

    f = request.files["file"]
    if not f.filename:
        return jsonify({"error": "No file selected"}), 400
    if not f.filename.lower().endswith(".zip"):
        return jsonify({"error": "Only .zip files are allowed"}), 400

    sv = db_query("SELECT * FROM servers WHERE id=%s", (sid,), fetch="one")
    if not sv:
        return jsonify({"error": "Server not found"}), 404

    srv_dir = get_server_dir(sv["server_id"])

    # Save to temp file
    tmp = tempfile.NamedTemporaryFile(suffix=".zip", delete=False)
    try:
        f.save(tmp.name)
        tmp.close()

        # Safety check + extract
        with zipfile.ZipFile(tmp.name, "r") as z:
            for name in z.namelist():
                # Prevent zip slip
                if ".." in name or name.startswith("/") or name.startswith("\\"):
                    return jsonify({"error": f"Unsafe path in ZIP: {name}"}), 400

            # Clear existing files first
            import shutil
            if os.path.exists(srv_dir):
                shutil.rmtree(srv_dir)
            os.makedirs(srv_dir)

            # Handle ZIP with single top-level folder (common pattern)
            names = z.namelist()
            top_dirs = set()
            for n in names:
                parts = n.split("/")
                if parts[0]:
                    top_dirs.add(parts[0])

            # If all files are inside one folder, strip that prefix
            strip_prefix = ""
            if len(top_dirs) == 1:
                prefix = list(top_dirs)[0] + "/"
                if all(n.startswith(prefix) or n == prefix for n in names):
                    strip_prefix = prefix

            for item in z.infolist():
                target_name = item.filename
                if strip_prefix and target_name.startswith(strip_prefix):
                    target_name = target_name[len(strip_prefix):]
                if not target_name:
                    continue
                target_path = os.path.join(srv_dir, target_name)
                if item.filename.endswith("/"):
                    os.makedirs(target_path, exist_ok=True)
                else:
                    os.makedirs(os.path.dirname(target_path), exist_ok=True)
                    with z.open(item) as src, open(target_path, "wb") as dst:
                        dst.write(src.read())

        file_count = sum(len(fs) for _, _, fs in os.walk(srv_dir))
        add_log(sid, f"[INFO] ZIP extracted: {file_count} file(s) uploaded")

        # Install requirements.txt if present
        req_file = os.path.join(srv_dir, "requirements.txt")
        if os.path.exists(req_file):
            add_log(sid, "[INFO] Found requirements.txt — installing packages...")
            threading.Thread(target=install_requirements, args=(sid, req_file), daemon=True).start()
        else:
            add_log(sid, "[INFO] No requirements.txt found. Ready to start.")

        return jsonify({"status": "ok", "message": f"Uploaded {file_count} files", "files": file_count})

    except zipfile.BadZipFile:
        return jsonify({"error": "Invalid or corrupted ZIP file"}), 400
    except Exception as e:
        return jsonify({"error": str(e)}), 500
    finally:
        try:
            os.unlink(tmp.name)
        except Exception:
            pass


# ─── Global error handlers ────────────────────────────────────────────────────

@app.errorhandler(500)
def internal_error(e):
    if request.path.startswith("/srv/") or request.path.startswith("/admin/api/"):
        return jsonify({"error": "Internal server error", "detail": str(e)}), 500
    return render_template("error.html", code=500, msg="Internal server error. Please try again."), 500


@app.errorhandler(404)
def not_found(e):
    if request.path.startswith("/srv/") or request.path.startswith("/admin/api/"):
        return jsonify({"error": "Not found"}), 404
    return redirect(url_for("login"))


@app.errorhandler(413)
def too_large(e):
    return jsonify({"error": "File too large. Maximum ZIP size is 50 MB."}), 413


# ─── Main ─────────────────────────────────────────────────────────────────────

if __name__ == "__main__":
    print(f"[BDX] DB mode  : {'SQLite (local file: bdx.db)' if USE_SQLITE else 'PostgreSQL'}")
    print(f"[BDX] PORT     : {PORT}")
    print(f"[BDX] Files dir: {UPLOAD_BASE}")
    create_tables()
    seed_admin()
    app.run(host="0.0.0.0", port=PORT, debug=False)
