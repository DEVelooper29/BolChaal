"""Issue a short-lived worker token for a local CLI stack using HS256."""
import base64
import hashlib
import hmac
import json
import os
import time


def encode(value):
    return base64.urlsafe_b64encode(value).rstrip(b"=")


if __name__ == "__main__":
    secret = os.environ["MEMORY_LOCAL_JWT_SECRET"].encode()
    header = encode(b'{"alg":"HS256","typ":"JWT"}')
    payload = encode(json.dumps({
        "role": "bolchaal_memory_writer", "exp": int(time.time()) + 3600,
    }).encode())
    message = header + b"." + payload
    signature = encode(hmac.new(secret, message, hashlib.sha256).digest())
    print((message + b"." + signature).decode())
