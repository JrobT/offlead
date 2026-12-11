#!/usr/bin/env python3
import csv
import datetime as dt
import io
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

EXPECTED_ACCOUNT = "propaapps@gmail.com"
PACKAGE = "app.offlead"
GMAIL_QUERY = (
    "newer_than:7d (from:(googleplay-noreply@google.com OR noreply-play-console@google.com "
    "OR sc-noreply@google.com) OR Offlead OR \"app.offlead\")"
)


def http(method, url, token=None, body=None, form=None):
    headers = {}
    data = None
    if token:
        headers["Authorization"] = f"Bearer {token}"
    if form is not None:
        data = urllib.parse.urlencode(form).encode()
        headers["Content-Type"] = "application/x-www-form-urlencoded"
    elif body is not None:
        data = json.dumps(body).encode()
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            raw = r.read()
            ctype = r.headers.get("Content-Type", "")
    except urllib.error.HTTPError as e:
        raise RuntimeError(f"HTTP {e.code} from {urllib.parse.urlparse(url).netloc}: {e.read()[:300]!r}")
    except urllib.error.URLError as e:
        raise RuntimeError(f"network error reaching {urllib.parse.urlparse(url).netloc}: {e.reason}")
    return json.loads(raw) if "json" in ctype else raw


def access_token():
    missing = [k for k in ("GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REFRESH_TOKEN") if not os.environ.get(k)]
    if missing:
        raise RuntimeError("missing environment variables: " + ", ".join(missing))
    res = http("POST", "https://oauth2.googleapis.com/token", form={
        "client_id": os.environ["GOOGLE_CLIENT_ID"],
        "client_secret": os.environ["GOOGLE_CLIENT_SECRET"],
        "refresh_token": os.environ["GOOGLE_REFRESH_TOKEN"],
        "grant_type": "refresh_token",
    })
    return res["access_token"]


def section(fn, *args):
    try:
        return fn(*args)
    except Exception as e:
        return {"error": str(e)}


def gmail(tok):
    base = "https://gmail.googleapis.com/gmail/v1/users/me"
    account = http("GET", f"{base}/profile", tok)["emailAddress"]
    if account.lower() != EXPECTED_ACCOUNT:
        return {"error": f"token is for {account}, not {EXPECTED_ACCOUNT}; not searched"}
    q = urllib.parse.quote(GMAIL_QUERY)
    listing = http("GET", f"{base}/messages?q={q}&maxResults=50", tok)
    out = []
    for m in listing.get("messages", []):
        msg = http("GET", f"{base}/messages/{m['id']}?format=full", tok)
        hdr = {h["name"].lower(): h["value"] for h in msg["payload"].get("headers", [])}
        out.append({
            "date": hdr.get("date"),
            "from": hdr.get("from"),
            "subject": hdr.get("subject"),
            "body": body_text(msg["payload"])[:4000],
            "link": f"https://mail.google.com/mail/u/?authuser={EXPECTED_ACCOUNT}#all/{m['threadId']}",
        })
    return {"account": account, "messages": out}


def body_text(part):
    import base64
    if part.get("mimeType") == "text/plain" and part.get("body", {}).get("data"):
        return base64.urlsafe_b64decode(part["body"]["data"]).decode("utf-8", "replace")
    for p in part.get("parts", []) or []:
        t = body_text(p)
        if t:
            return t
    if part.get("mimeType") == "text/html" and part.get("body", {}).get("data"):
        import re
        html = base64.urlsafe_b64decode(part["body"]["data"]).decode("utf-8", "replace")
        return re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", html))
    return ""


def search_console(tok):
    site = os.environ.get("OFFLEAD_SC_SITE", "sc-domain:offlead.uk")
    url = "https://searchconsole.googleapis.com/webmasters/v3/sites/" + urllib.parse.quote(site, safe="") + "/searchAnalytics/query"
    end = dt.date.today() - dt.timedelta(days=3)
    cur = (end - dt.timedelta(days=6), end)
    prev = (cur[0] - dt.timedelta(days=7), cur[0] - dt.timedelta(days=1))

    def totals(a, b):
        rows = http("POST", url, tok, {"startDate": a.isoformat(), "endDate": b.isoformat()}).get("rows", [])
        r = rows[0] if rows else {}
        return {"from": a.isoformat(), "to": b.isoformat(), "clicks": r.get("clicks", 0), "impressions": r.get("impressions", 0),
                "ctr": round(r.get("ctr", 0) * 100, 2), "position": round(r.get("position", 0), 1)}

    def top(dim):
        rows = http("POST", url, tok, {"startDate": cur[0].isoformat(), "endDate": cur[1].isoformat(),
                                       "dimensions": [dim], "rowLimit": 10}).get("rows", [])
        return [{dim: r["keys"][0], "clicks": r["clicks"], "impressions": r["impressions"],
                 "position": round(r["position"], 1)} for r in rows]

    return {"site": site, "this_week": totals(*cur), "last_week": totals(*prev),
            "top_queries": top("query"), "top_pages": top("page")}


def youtube(tok):
    vid = os.environ.get("OFFLEAD_VIDEO_ID", "EgsUhzVfIgA")
    res = http("GET", f"https://youtube.googleapis.com/youtube/v3/videos?part=snippet,statistics&id={vid}", tok)
    items = res.get("items", [])
    if not items:
        return {"error": f"video {vid} not found or not visible"}
    s = items[0]["statistics"]
    return {"title": items[0]["snippet"]["title"], "views": int(s.get("viewCount", 0)),
            "likes": int(s.get("likeCount", 0)), "comments": int(s.get("commentCount", 0))}


def play_bucket():
    bucket = os.environ.get("OFFLEAD_PLAY_BUCKET")
    return bucket.replace("gs://", "").strip("/") if bucket else None


def bucket_csv(tok, bucket, name):
    url = f"https://storage.googleapis.com/storage/v1/b/{bucket}/o/{urllib.parse.quote(name, safe='')}?alt=media"
    try:
        raw = http("GET", url, tok)
    except RuntimeError as e:
        if "HTTP 404" in str(e):
            return []
        raise
    text = raw.decode("utf-16") if raw[:2] in (b"\xff\xfe", b"\xfe\xff") else raw.decode("utf-8-sig")
    return list(csv.DictReader(io.StringIO(text)))


def play_installs(tok):
    bucket = play_bucket()
    if not bucket:
        return {"error": "OFFLEAD_PLAY_BUCKET not set"}
    today = dt.date.today()
    months = {today.strftime("%Y%m"), (today.replace(day=1) - dt.timedelta(days=1)).strftime("%Y%m")}
    rows = []
    for ym in sorted(months):
        rows.extend(bucket_csv(tok, bucket, f"stats/installs/installs_{PACKAGE}_{ym}_overview.csv"))
    if not rows:
        return {"error": "no installs report found yet (Play exports can take a few days)"}
    rows.sort(key=lambda r: r.get("Date", ""))
    keep = ["Date", "Daily Device Installs", "Daily Device Uninstalls", "Daily User Installs",
            "Daily User Uninstalls", "Total User Installs", "Active Device Installs", "Install events"]
    return {"daily": [{k: r[k] for k in keep if k in r} for r in rows[-14:]]}


def _number(value):
    try:
        return float(value)
    except (TypeError, ValueError):
        return None


def summarise_reviews(reviews, ratings):
    latest = {}
    for r in reviews:
        key = r.get("Review Link") or r.get("Review Submit Millis Since Epoch")
        if key not in latest or r.get("Review Last Update Millis Since Epoch", "") > latest[key].get("Review Last Update Millis Since Epoch", ""):
            latest[key] = r
    rows = sorted(latest.values(), key=lambda r: r.get("Review Submit Date and Time", ""))
    ratings = sorted((r for r in ratings if _number(r.get("Total Average Rating")) is not None), key=lambda r: r.get("Date", ""))
    return {
        "reviews_total": len(rows),
        "average_rating": _number(ratings[-1]["Total Average Rating"]) if ratings else None,
        "rating_as_of": ratings[-1]["Date"] if ratings else None,
        "reviews": [
            {
                "date": r.get("Review Submit Date and Time", "")[:10],
                "stars": r.get("Star Rating"),
                "version": r.get("App Version Name"),
                "text": r.get("Review Text", "")[:300],
                "replied": bool(r.get("Developer Reply Text")),
            }
            for r in rows[-10:]
        ],
    }


def play_reviews(tok):
    bucket = play_bucket()
    if not bucket:
        return {"error": "OFFLEAD_PLAY_BUCKET not set"}
    listing = http("GET", f"https://storage.googleapis.com/storage/v1/b/{bucket}/o?prefix=reviews/reviews_{PACKAGE}_", tok)
    reviews = []
    for item in listing.get("items", []):
        reviews.extend(bucket_csv(tok, bucket, item["name"]))
    today = dt.date.today()
    ratings = []
    for day in (today.replace(day=1) - dt.timedelta(days=1), today):
        ratings.extend(bucket_csv(tok, bucket, f"stats/ratings/ratings_{PACKAGE}_{day:%Y%m}_overview.csv"))
    return summarise_reviews(reviews, ratings)


def main():
    out = {"generated": dt.datetime.now(dt.timezone.utc).isoformat()}
    try:
        tok = access_token()
    except Exception as e:
        out["error"] = f"could not get a Google access token: {e}"
        print(json.dumps(out, indent=2))
        sys.exit(1)
    out["gmail"] = section(gmail, tok)
    out["search_console"] = section(search_console, tok)
    out["youtube"] = section(youtube, tok)
    out["play_installs"] = section(play_installs, tok)
    out["play_reviews"] = section(play_reviews, tok)
    print(json.dumps(out, indent=2, default=str))


if __name__ == "__main__":
    main()
