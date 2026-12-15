"""Exercise the preview vhost with a local TLS certificate and disposable upstream."""

import http.client
import json
import socket
import ssl
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


class Fixture(BaseHTTPRequestHandler):
    def do_GET(self):
        body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        self.send_response(204 if self.command == "OPTIONS" else 200)
        if self.path.startswith(("/api/actions/sell", "/actions.json")):
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET,POST,OPTIONS")
            self.send_header("X-Action-Version", "2.4")
        self.end_headers()
        if self.command != "OPTIONS":
            self.wfile.write(json.dumps([len(body), dict(self.headers)]).encode())

    do_POST = do_OPTIONS = do_GET

    def log_message(self, *args):
        return


def port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def check(upstream, directory):
    http_port, tls_port = port(), port()
    subprocess.run(
        ["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
         "-subj", "/CN=127.0.0.1", "-addext", "subjectAltName=IP:127.0.0.1",
         "-keyout", "test.key", "-out", "test.pem"],
        cwd=directory, check=True, stderr=subprocess.PIPE,
    )
    template = Path(__file__).with_name("last-bid.nginx.conf").read_text()
    for source, target in [
        ("listen 80;", f"listen 127.0.0.1:{http_port};"),
        ("listen 443 ssl;", f"listen 127.0.0.1:{tls_port} ssl;"),
        ("/etc/letsencrypt/live/last-bid.example.invalid/fullchain.pem", "test.pem"),
        ("/etc/letsencrypt/live/last-bid.example.invalid/privkey.pem", "test.key"),
        ("127.0.0.1/32 1;", "127.0.0.1/32 1; 127.0.0.2/31 1; 127.0.0.4/30 1;"),
    ]:
        assert template.count(source) == 1, source
        template = template.replace(source, target)
    assert template.count("127.0.0.1:3210") == 2
    template = template.replace("127.0.0.1:3210", f"127.0.0.1:{upstream.server_port}")
    template = template.replace("/var/log/nginx/last-bid.access.log", "preview.log")
    config = """pid local.pid;
error_log stderr warn;
events {}
http {
access_log off;
client_body_temp_path body;
proxy_temp_path proxy;
fastcgi_temp_path fastcgi;
uwsgi_temp_path uwsgi;
scgi_temp_path scgi;
"""
    (directory / "nginx.conf").write_text(config + template + "\n}\n")
    command = ["nginx", "-p", str(directory) + "/", "-c", "nginx.conf"]
    subprocess.run([*command, "-t"], check=True)
    context = ssl.create_default_context(cafile=str(directory / "test.pem"))
    process = subprocess.Popen([*command, "-g", "daemon off;"])
    try:
        for _ in range(100):
            if process.poll() is not None:
                raise RuntimeError("nginx stopped before the test")
            try:
                with socket.create_connection(("127.0.0.1", tls_port), timeout=1):
                    break
            except ConnectionRefusedError:
                time.sleep(0.02)

        def request(path, status, method="GET", ip=1, body=b""):
            conn = http.client.HTTPSConnection(
                "127.0.0.1", tls_port, timeout=3, context=context,
                source_address=(f"127.0.0.{ip}", 0),
            )
            headers = {"Host": "last-bid.example.invalid", "Content-Type": "application/json",
                       "X-Forwarded-For": "192.0.2.1", "X-Real-IP": "192.0.2.2",
                       "Forwarded": "for=192.0.2.3", "Client-IP": "192.0.2.4"}
            try:
                conn.request(method, path, body, headers)
                response = conn.getresponse()
                data = response.read()
                assert response.status == status, (path, ip, response.status, status)
                if path.startswith(("/api/actions/sell", "/actions.json")):
                    assert response.headers.get_all("Access-Control-Allow-Origin") == ["*"]
                    if status == 204:
                        assert "OPTIONS" in response.headers["Access-Control-Allow-Methods"]
                        assert response.headers["X-Action-Version"] == "2.4"
                if status == 429:
                    assert response.headers["Retry-After"] == "15"
                if status == 200:
                    size, sent = json.loads(data)
                    assert size == len(body)
                    assert sent["X-Forwarded-For"] == sent["X-Real-IP"] == f"127.0.0.{ip}"
                    assert "Forwarded" not in sent and "Client-IP" not in sent
                    assert sent["Host"] == headers["Host"] and sent["X-Forwarded-Proto"] == "https"
            finally:
                conn.close()

        request("/api/scan", 403, ip=8)
        request("/api/report", 403, ip=8)
        request("/api/actions/sell", 413, "POST", body=b"x"*4097)
        request("/api/report", 413, "POST", body=b"x"*16385)
        request("/api/actions/sell", 204, "OPTIONS")
        request("/api/sell-tx", 200, "POST", body=b"x"*4096)
        request("/api/vault", 200, "POST")
        request("/api/actions/sell", 429, "POST")
        request("/api/actions/sell", 200, "POST", 2)
        request("/api/sell-tx", 200, "POST", 3)
        request("/api/vault", 429, "POST", 4)
        request("/api/scan?wallet=test", 200)
        request("/api/evidence", 200, "POST")
        request("/api/report", 200, "POST", body=b"x"*16384)
        request("/api/scan?wallet=other", 429)
        request("/api/devnet", 200, ip=2)
        request("/api/vault", 200, ip=3)
        request("/api/scan", 200, ip=4)
        request("/api/report", 429, ip=5)
        request("/api/receipt", 200)
        request("/api/evidence/receipt-hash", 200)
        request("/actions.json", 200)
        request("/api/actions/sell", 204, "OPTIONS")
        lines = (directory / "preview.log").read_text().splitlines()
        assert "GET market 429" in lines and "POST review 429" in lines
        for line in lines:
            method, group, status = line.split(" ")
            assert method in ("GET", "OPTIONS", "POST")
            assert group in ("market", "review", "read") and status.isdigit()
        print("PASS: TLS, preview ACL, trusted peer headers, body limits, Action CORS, redacted logs, per-IP and aggregate 429s")
    finally:
        process.terminate()
        process.wait(timeout=5)


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Run without Python optimization so assertions are active")
    with tempfile.TemporaryDirectory() as tmp, ThreadingHTTPServer(("127.0.0.1", 0), Fixture) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            check(server, Path(tmp))
        finally:
            server.shutdown()
