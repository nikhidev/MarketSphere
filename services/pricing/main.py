"""Stateless pricing and discovery computations. Commerce data belongs to the API."""
from collections import Counter
from typing import Annotated, Literal

from fastapi import FastAPI
from pydantic import BaseModel, Field, StringConstraints, field_validator, model_validator

app = FastAPI(title="MarketSphere pricing and discovery", version="1.0.0")
Category = Literal["Home", "Tech", "Style", "Outdoors"]
Cents = Annotated[int, Field(ge=0, le=10_000_000_000, strict=True)]
Bps = Annotated[int, Field(ge=0, le=10_000, strict=True)]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=120)]


class Candidate(BaseModel):
    id: Annotated[str, StringConstraints(pattern=r"^[1-9][0-9]{0,17}$")]
    category: Category
    popularity: Annotated[int, Field(ge=0, le=100_000_000)]


class Recommendation(BaseModel):
    candidates: list[Candidate] = Field(max_length=500)
    history: list[Category] = Field(default_factory=list, max_length=100)
    limit: int = Field(default=4, ge=1, le=20)

    @model_validator(mode="after")
    def unique_candidates(self):
        if len({row.id for row in self.candidates}) != len(self.candidates):
            raise ValueError("Candidate identifiers must be unique")
        return self


class Quote(BaseModel):
    subtotal: Cents
    minimum: Cents = 0
    promotion_bps: Bps = 0
    commission_bps: Bps = 1200


class FeedRow(BaseModel):
    code: Annotated[str, StringConstraints(pattern=r"^[A-Z0-9_-]{3,40}$")]
    name: Name
    category: Category
    price: Annotated[int, Field(strict=True, ge=1, le=10_000_000)]

    @field_validator("code", mode="before")
    @classmethod
    def normalize_code(cls, value):
        return value.strip().upper() if isinstance(value, str) else value


class Feed(BaseModel):
    rows: list[dict] = Field(max_length=1000)


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/quote")
def quote(data: Quote):
    discount = data.subtotal * data.promotion_bps // 10_000 if data.subtotal >= data.minimum else 0
    total = data.subtotal - discount
    commission = total * data.commission_bps // 10_000
    return {"discount": discount, "total": total, "commission": commission, "seller_net": total - commission}


@app.post("/recommendations")
def recommendations(data: Recommendation):
    weights = Counter(data.history)
    ranked = sorted(data.candidates, key=lambda row: (-weights[row.category], -row.popularity, int(row.id)))
    return {"items": [
        {"id": row.id, "reason": f"Matches your interest in {row.category}" if weights[row.category] else "Popular across the marketplace"}
        for row in ranked[:data.limit]
    ]}


@app.post("/feed")
def normalize_feed(data: Feed):
    valid, errors, seen = [], [], set()
    for index, payload in enumerate(data.rows, start=1):
        try:
            row = FeedRow.model_validate(payload)
            if row.code in seen:
                errors.append({"row": index, "error": "Duplicate SKU code"})
                continue
            seen.add(row.code)
            valid.append(row.model_dump())
        except ValueError:
            errors.append({"row": index, "error": "Invalid name, SKU, category or price"})
    return {"rows": valid, "errors": errors}
