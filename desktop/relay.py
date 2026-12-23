"""One request on a private docker exec pipe to the checked API container."""
import http.client
import json
import sys

message = json.load(sys.stdin)
headers = {
    "Sec-Fetch-Site": "same-origin",
    "Origin": "http://127.0.0.1:5180",
    "X-Studio-Origin": "http://127.0.0.1:5180",
    "Content-Type": "application/json",
    "Cookie": message.get("cookie", ""),
}
if message.get("key"):
    headers["Idempotency-Key"] = message["key"]
connection = http.client.HTTPConnection("127.0.0.1", 8000, timeout=30)
body = message.get("body")
connection.request("GET" if body is None else "POST", message["path"],
                   body.encode() if body is not None else None, headers)
response = connection.getresponse()
print(json.dumps({
    "status": response.status,
    "session": response.getheader("Set-Cookie", "").split(";")[0],
    "stream": response.getheader("Content-Type", "").startswith("text/event-stream"),
}), flush=True)
while chunk := response.read1(16384):
    sys.stdout.buffer.write(chunk)
    sys.stdout.buffer.flush()
