"""Start an isolated local match with two temporary reviewer accounts."""
import os
import secrets

if __name__ == "__main__":
    os.environ.update(DB=":memory:", AI_KEY="")
    import server

    for role in ("fan", "admin"):
        email = role + "@example.org"
        password = secrets.token_urlsafe(15)
        salt = secrets.token_hex(16)
        server.sql(
            "INSERT INTO users VALUES(NULL,?,?,?,?,?)",
            (email, "Test " + role, salt, server.digest(password, salt), role),
        )
        print(f"{role} login   {email}   {password}", flush=True)
    print("Local test only. Accounts and match data disappear on shutdown.", flush=True)
    server.web.run_app(server.app, host="127.0.0.1", port=8090)
