from fastapi.testclient import TestClient

from main import app

client = TestClient(app)


def test_quote_integer_arithmetic_and_minimum():
    result = client.post("/quote", json={"subtotal": 999, "promotion_bps": 1000, "commission_bps": 1200})
    assert result.json() == {"discount": 99, "total": 900, "commission": 108, "seller_net": 792}
    assert client.post("/quote", json={"subtotal": 999, "minimum": 1000, "promotion_bps": 1000}).json()["discount"] == 0
    assert client.post("/quote", json={"subtotal": -1}).status_code == 422


def test_ranking_has_stable_ties_and_explainable_fallback():
    candidates = [
        {"id": "1", "category": "Home", "popularity": 20},
        {"id": "3", "category": "Tech", "popularity": 8},
        {"id": "2", "category": "Tech", "popularity": 8},
    ]
    fallback = client.post("/recommendations", json={"candidates": candidates}).json()["items"]
    personalized = client.post("/recommendations", json={"candidates": candidates, "history": ["Tech"]}).json()["items"]
    assert [row["id"] for row in fallback] == ["1", "2", "3"]
    assert [row["id"] for row in personalized] == ["2", "3", "1"]
    assert personalized[0]["reason"] == "Matches your interest in Tech"
    assert client.post("/recommendations", json={"candidates": [candidates[0]] * 2}).status_code == 422


def test_feed_tracks_bad_rows_and_duplicate_skus_in_a_bulk_batch():
    row = {"code": " demo-2 ", "name": " Lamp ", "category": "Home", "price": 1200}
    result = client.post("/feed", json={"rows": [row, row, {**row, "price": -1}]})
    assert result.json()["rows"] == [{"code": "DEMO-2", "name": "Lamp", "category": "Home", "price": 1200}]
    assert [entry["row"] for entry in result.json()["errors"]] == [2, 3]
    batch = [{**row, "code": f"SKU-{index}"} for index in range(1000)]
    assert len(client.post("/feed", json={"rows": batch}).json()["rows"]) == 1000
