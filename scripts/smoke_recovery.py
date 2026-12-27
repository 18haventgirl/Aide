"""Exercise disposable loopback CI stacks with a real certificate and a fictional record."""
import argparse
from http.client import HTTPConnection, HTTPSConnection
from http.cookies import SimpleCookie
import json
import os
from pathlib import Path
import ssl

ORIGIN = "https://localhost:8443"
ACCOUNT = "ci-user"
PREFERENCE = {"body": "演练前准备提纲", "category": "preference", "enabled": True, "pinned": False}
SAMPLE = {"observed_at": "2026-11-04T07:15:00+08:00", "title": "虚构恢复测试",
          "record_type": "vital", "details": {"temperature_c": 37.2}, "idempotency_key": "drill-v1"}


def request(conn, path, *, payload=None, headers=None, expected=200):
    data = None if payload is None else json.dumps(payload).encode()
    conn.request("GET" if data is None else "POST", path, data,
                 {"Content-Type": "application/json", **(headers or {})})
    response = conn.getresponse()
    body = response.read()
    if response.status != expected:
        raise RuntimeError(f"Unexpected {response.status} for {path}, expected {expected}")
    return response.headers, body


def check_record(conn, headers):
    reply, body = request(conn, "/api/assistant", headers=headers)
    assert reply["Cache-Control"] == "no-store"
    assert [m["body"] for m in json.loads(body)["memories"]] == [PREFERENCE["body"]]
    reply, body = request(conn, "/api/evidence", headers=headers)
    assert reply["Cache-Control"] == "no-store"
    rows = json.loads(body)["data"]["records"]
    assert len(rows) == 1 and rows[0]["title"] == SAMPLE["title"]
    assert any(row["key"] == "temperature_c" and row["value"] == "37.2" for row in rows[0]["facts"])


def seed(credentials):
    conn = HTTPConnection("127.0.0.1", 8000, timeout=10)
    try:
        _, body = request(conn, "/api/auth/login", payload=credentials)
        session = json.loads(body)["data"]
        headers = {"Authorization": "Bearer " + session["access_token"]}
        uid = session["user_info"]["user_id"]
        request(conn, f"/api/health-records/{uid}", payload=SAMPLE, headers=headers)
        request(conn, "/api/assistant/memories", payload=PREFERENCE, headers=headers)
        check_record(conn, headers)
        # Leave an active session in the source. Snapshot verification rejects
        # any carried-over session even before we start the restored service.
        print("PASS  Recreated container retained its account and accepted a memory and a measurement.")
    finally:
        conn.close()


def verify(credentials, ca_file):
    # Trust only this isolated drill CA, scoped to this connection. The runner
    # and host trust stores remain untouched. Use a DNS name for SNI and verify its certificate.
    context = ssl.create_default_context(cafile=str(ca_file))
    conn = HTTPSConnection("localhost", 8443, timeout=10, context=context)
    try:
        headers, body = request(conn, "/workspace")
        assert b'id="root"' in body and "frame-ancestors 'none'" in headers["Content-Security-Policy"]
        media, art = request(conn, "/aide-dawn.webp")
        assert media.get_content_type() == "image/webp"
        assert art[:4] == b"RIFF" and art[8:12] == b"WEBP"
        request(conn, "/docs", expected=404)
        request(conn, "/api/evidence", expected=401)
        request(conn, "/api/assistant", expected=401)
        request(conn, "/api/auth/login", payload=credentials, headers={"Origin": "https://other.invalid"}, expected=403)
        headers, body = request(conn, "/api/auth/login", payload=credentials, headers={"Origin": ORIGIN})
        assert "access_token" not in json.loads(body)["data"]
        session = SimpleCookie(headers["Set-Cookie"])["__Host-aide"]
        assert session["secure"] and session["httponly"] and session["samesite"].lower() == "strict"
        assert session["path"] == "/" and not session["domain"]
        browser = {"Cookie": f"{session.key}={session.value}", "Origin": ORIGIN}
        check_record(conn, browser)
        request(conn, "/api/auth/logout", payload={}, headers=browser)
        request(conn, "/api/evidence", headers=browser, expected=401)
        request(conn, "/api/assistant", headers=browser, expected=401)
        print("PASS  Trusted HTTPS, origin checks, protected cookies, restored data and logout.")
    finally:
        conn.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--seed", action="store_true")
    mode.add_argument("--verify", type=Path, metavar="DRILL_ROOT_CA")
    args = parser.parse_args()
    credentials = {"username": ACCOUNT, "password": os.environ["SMOKE_PASSWORD"]}
    if args.seed:
        seed(credentials)
    else:
        verify(credentials, args.verify)
