#!/usr/bin/env python3
"""Local blog editor for this site.

Start it by double-clicking bin/blog-editor/start.command in Finder, or run from the
repo root:
    python3 bin/blog-editor/server.py --open
It opens http://localhost:4001/editor/ in the browser.

What it does:
- Lists drafts (_drafts/<slug>.md) and published posts (_posts/YYYY-MM-DD-<slug>.md).
- Edits the front matter fields and the Markdown body, and saves to the same file.
- Saves dropped or chosen images to assets/img/blog/<slug>/, shrunk to 2000 px and
  without metadata (GPS), and inserts a figure include for them.
- Publishes a draft (moves it to _posts/ with the date in the file name), or moves a
  post back to _drafts/. Nothing goes live until you commit and push.
- Shows the preview from the Jekyll server on port 4000. Every other path is passed
  through to it, so the preview has the same origin as the editor. If nothing answers
  on port 4000, it starts `jekyll serve --drafts` itself and stops it on exit.

Only the Python standard library is used. The server listens on 127.0.0.1 only.
"""
import base64, datetime as dt, http.server, json, os, re, shutil, signal, socketserver
import subprocess, sys, time, urllib.error, urllib.request

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
HERE = os.path.dirname(os.path.abspath(__file__))
PORT, JEKYLL = 4001, "http://127.0.0.1:4000"
ENV_BIN = os.path.expanduser("~/lib/miniconda3/envs/jekyll/bin")
DRAFTS, POSTS = os.path.join(ROOT, "_drafts"), os.path.join(ROOT, "_posts")
IMAGES = os.path.join(ROOT, "assets", "img", "blog")
TEMPLATE = "0000-00-00-template.md"
DATE_NAME = re.compile(r"^(\d{4}-\d{2}-\d{2})-(.+)\.md$")
FIELDS = ["title", "date", "description", "tags"]
jekyll_proc = None


# ---------- files ----------

def slug_of(name):
    m = DATE_NAME.match(name)
    return m.group(2) if m else name[:-3]

def slugify(text):
    s = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return s[:60].strip("-") or "untitled"

def safe_path(rel):
    """Map 'drafts/x.md' or 'posts/x.md' to a real path, refusing anything else."""
    kind, _, name = rel.partition("/")
    folder = {"drafts": DRAFTS, "posts": POSTS}.get(kind)
    if not folder or not re.fullmatch(r"[A-Za-z0-9._-]+\.md", name) or name == TEMPLATE:
        raise ValueError("bad file name")
    return os.path.join(folder, name)

def split(text):
    """Return (front matter text, body). Front matter is between the first 2 '---' lines."""
    m = re.match(r"^---\n(.*?)\n---\n?(.*)$", text, re.S)
    return (m.group(1), m.group(2)) if m else ("", text)

def get_field(fm, key):
    m = re.search(rf"^{key}:[ \t]*(.*)$", fm, re.M)
    if not m:
        return ""
    v = m.group(1).strip()
    if len(v) >= 2 and v[0] == v[-1] and v[0] in "\"'":
        v = v[1:-1]
    return v

def yaml_value(v):
    v = v.replace("\n", " ").strip()
    if v == "" or re.search(r"(^[\[\]{}>|*&!%@`#'\"-])|(: )|( #)|(:$)", v):
        return json.dumps(v, ensure_ascii=False)
    return v

def set_field(fm, key, value):
    line = f"{key}: {yaml_value(value)}" if key != "date" else f"date: {value.strip()}"
    if re.search(rf"^{key}:.*$", fm, re.M):
        return re.sub(rf"^{key}:.*$", lambda _: line, fm, count=1, flags=re.M)
    return fm + ("\n" if fm else "") + line

def info(path, kind):
    name = os.path.basename(path)
    fm, body = split(open(path, encoding="utf-8").read())
    date = get_field(fm, "date")
    slug = slug_of(name)
    m = DATE_NAME.match(name)
    year = date[:4] if date else (m.group(1)[:4] if m else str(dt.date.today().year))
    return {"file": f"{kind}/{name}", "kind": kind, "slug": slug,
            "title": get_field(fm, "title") or slug, "date": date,
            "words": len(re.findall(r"\w+", body)), "url": f"/blog/{year}/{slug}/",
            "modified": os.path.getmtime(path)}

def list_posts():
    out = []
    for kind, folder in (("drafts", DRAFTS), ("posts", POSTS)):
        if os.path.isdir(folder):
            for n in os.listdir(folder):
                if n.endswith(".md") and n != TEMPLATE:
                    out.append(info(os.path.join(folder, n), kind))
    out.sort(key=lambda p: -p["modified"])
    return out

def now_stamp():
    t = dt.datetime.now().astimezone()
    return t.strftime("%Y-%m-%d %H:%M:00%z")

NEW_POST = """---
layout: post
title: {title}
date: {date}
description: One sentence. It shows in the blog list and in link previews.
tags:
related_posts: false
---

Start with the main point: what this post is about and why it matters.

## First section

Write here. Drag an image into the editor to add it.
"""


# ---------- images ----------

def tool(name):
    p = os.path.join(ENV_BIN, name)
    return p if os.path.exists(p) else shutil.which(name)

def save_image(slug, filename, data):
    folder = os.path.join(IMAGES, slugify(slug))
    os.makedirs(folder, exist_ok=True)
    stem, ext = os.path.splitext(os.path.basename(filename))
    stem = slugify(stem) or "image"
    ext = ext.lower()
    if ext not in (".jpg", ".jpeg", ".png", ".heic", ".webp", ".gif"):
        raise ValueError("use a JPG, PNG, HEIC, WebP or GIF image")
    out_ext = ".png" if ext in (".png", ".gif") else ".jpg"
    n, target = 1, os.path.join(folder, stem + out_ext)
    while os.path.exists(target):  # never overwrite; also avoids X.jpg/X.png WebP clashes
        n += 1
        target = os.path.join(folder, f"{stem}-{n}{out_ext}")
    tmp = target + ".upload" + ext
    with open(tmp, "wb") as f:
        f.write(data)
    magick, sips = tool("magick"), shutil.which("sips")
    try:
        if magick:
            subprocess.run([magick, tmp, "-auto-orient", "-resize", "2000x2000>", "-strip",
                            "-quality", "88", target], check=True, capture_output=True)
        elif sips:
            subprocess.run([sips, "-s", "format", "png" if out_ext == ".png" else "jpeg",
                            "-Z", "2000", tmp, "--out", target], check=True, capture_output=True)
        else:
            shutil.copy(tmp, target)
    finally:
        os.remove(tmp)
    return os.path.relpath(target, ROOT)


# ---------- Jekyll ----------

def jekyll_up():
    try:
        urllib.request.urlopen(JEKYLL + "/", timeout=2)
        return True
    except Exception:
        return False

def start_jekyll():
    global jekyll_proc
    env = dict(os.environ, PATH=ENV_BIN + os.pathsep + os.environ.get("PATH", ""))
    log = open(os.path.join(HERE, "jekyll.log"), "w")
    jekyll_proc = subprocess.Popen(["bundle", "exec", "jekyll", "serve", "--lsi", "--livereload", "--drafts"],
                                   cwd=ROOT, env=env, stdout=log, stderr=subprocess.STDOUT)
    print("Starting Jekyll with --drafts (log: bin/blog-editor/jekyll.log) ...", flush=True)

def stop_jekyll(*_):
    if jekyll_proc and jekyll_proc.poll() is None:
        jekyll_proc.terminate()
    sys.exit(0)


# ---------- HTTP ----------

class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *a):
        pass

    def local_only(self):
        host = (self.headers.get("Host") or "").split(":")[0]
        return host in ("localhost", "127.0.0.1")

    def send(self, code, body, ctype="application/json"):
        if isinstance(body, (dict, list)):
            body = json.dumps(body, ensure_ascii=False).encode()
        elif isinstance(body, str):
            body = body.encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if not self.local_only():
            return self.send(403, {"error": "local only"})
        path = self.path.split("?")[0]
        if path in ("/editor", "/editor/"):
            return self.send(200, open(os.path.join(HERE, "index.html"), "rb").read(), "text/html; charset=utf-8")
        if path == "/api/posts":
            return self.send(200, {"posts": list_posts(), "jekyll": jekyll_up(),
                                   "starting": bool(jekyll_proc and jekyll_proc.poll() is None)})
        if path == "/api/post":
            from urllib.parse import parse_qs, urlparse
            try:
                p = safe_path(parse_qs(urlparse(self.path).query)["file"][0])
                fm, body = split(open(p, encoding="utf-8").read())
            except (ValueError, KeyError, FileNotFoundError) as e:
                return self.send(400, {"error": str(e)})
            kind = "posts" if p.startswith(POSTS) else "drafts"
            return self.send(200, {**info(p, kind), "fields": {k: get_field(fm, k) for k in FIELDS}, "body": body})
        return self.proxy()

    def do_POST(self):
        # Browsers only send this header from our own page (a custom header forces a
        # CORS preflight, which this server never approves), so other sites cannot post here.
        if not self.local_only() or self.headers.get("X-Blog-Editor") != "1":
            return self.send(403, {"error": "forbidden"})
        try:
            data = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
            return self.send(200, self.api(self.path, data))
        except (ValueError, FileExistsError, FileNotFoundError, subprocess.CalledProcessError) as e:
            return self.send(400, {"error": str(e)})

    def api(self, path, d):
        if path == "/api/new":
            os.makedirs(DRAFTS, exist_ok=True)
            title = (d.get("title") or "Untitled").strip()
            base = slugify(title); slug, n = base, 1
            while os.path.exists(os.path.join(DRAFTS, slug + ".md")) or any(
                    slug_of(x) == slug for x in (os.listdir(POSTS) if os.path.isdir(POSTS) else [])):
                n += 1; slug = f"{base}-{n}"
            p = os.path.join(DRAFTS, slug + ".md")
            open(p, "w", encoding="utf-8").write(NEW_POST.format(title=yaml_value(title), date=now_stamp()))
            return info(p, "drafts")
        if path == "/api/save":
            p = safe_path(d["file"])
            fm, _ = split(open(p, encoding="utf-8").read())
            for k in FIELDS:
                if k in d.get("fields", {}):
                    fm = set_field(fm, k, d["fields"][k])
            open(p, "w", encoding="utf-8").write(f"---\n{fm}\n---\n{d.get('body', '')}")
            return info(p, "posts" if p.startswith(POSTS) else "drafts")
        if path == "/api/image":
            rel = save_image(d["slug"], d["name"], base64.b64decode(d["data"]))
            return {"path": rel}
        if path == "/api/publish":
            p = safe_path(d["file"])
            if not p.startswith(DRAFTS):
                raise ValueError("only a draft can be published")
            fm, body = split(open(p, encoding="utf-8").read())
            date = get_field(fm, "date") or now_stamp()
            if not re.match(r"\d{4}-\d{2}-\d{2}", date):
                raise ValueError("set the date as YYYY-MM-DD HH:MM:SS-0600 first")
            os.makedirs(POSTS, exist_ok=True)
            target = os.path.join(POSTS, f"{date[:10]}-{slug_of(os.path.basename(p))}.md")
            if os.path.exists(target):
                raise FileExistsError(f"{os.path.relpath(target, ROOT)} already exists")
            open(target, "w", encoding="utf-8").write(f"---\n{set_field(fm, 'date', date)}\n---\n{body}")
            os.remove(p)
            return info(target, "posts")
        if path == "/api/unpublish":
            p = safe_path(d["file"])
            if not p.startswith(POSTS):
                raise ValueError("only a published post can be moved back")
            target = os.path.join(DRAFTS, slug_of(os.path.basename(p)) + ".md")
            if os.path.exists(target):
                raise FileExistsError(f"{os.path.relpath(target, ROOT)} already exists")
            os.makedirs(DRAFTS, exist_ok=True)
            shutil.move(p, target)
            return info(target, "drafts")
        raise ValueError("unknown action")

    def proxy(self):
        """Pass any other path to the Jekyll server, so the preview shares our origin."""
        try:
            r = urllib.request.urlopen(JEKYLL + self.path, timeout=30)
            code, body, ctype = r.status, r.read(), r.headers.get("Content-Type", "text/html")
        except urllib.error.HTTPError as e:
            code, body, ctype = e.code, e.read(), e.headers.get("Content-Type", "text/html")
        except Exception:
            code, body, ctype = 502, b"<p style='font:14px sans-serif'>The Jekyll server is not running yet.</p>", "text/html"
        self.send(code, body, ctype)


class Server(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


if __name__ == "__main__":
    signal.signal(signal.SIGINT, stop_jekyll)
    signal.signal(signal.SIGTERM, stop_jekyll)
    if not jekyll_up():
        start_jekyll()
    else:
        print("Using the Jekyll server already on port 4000. It needs --drafts to preview drafts.", flush=True)
    print(f"Blog editor: http://localhost:{PORT}/editor/  (Ctrl+C to stop)", flush=True)
    server = Server(("127.0.0.1", PORT), Handler)
    if "--open" in sys.argv:
        import webbrowser
        webbrowser.open(f"http://localhost:{PORT}/editor/")
    server.serve_forever()
