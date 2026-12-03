from fastapi.testclient import TestClient


def auth_headers_for(client: TestClient, email: str, password: str) -> dict[str, str]:
    res = client.post("/api/v1/auth/login", json={"email": email, "password": password})
    assert res.status_code == 200, f"Login failed for {email}: {res.text}"
    token = res.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


def authenticate_as_admin(client: TestClient) -> TestClient:
    headers = auth_headers_for(client, "admin@zeroclick.local", "Admin123!")
    client.headers.update(headers)
    return client
