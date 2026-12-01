#!/usr/bin/env bash
# Fills a RUNNING URL Shortener API with demo data, so the UI and the stats look alive.
#
# Usage (from the project folder, with the server already running):
#   bash demo.sh                      # uses http://localhost:3000
#   bash demo.sh https://your-app.example.com
#
# It uses only the public API, so it also works as a quick smoke test.
# Only run it against a demo or development database, never real data.

set -u

BASE="${1:-http://localhost:3000}"
EMAIL="demo@example.com"
PASSWORD="correct-horse-battery"

echo "Demo data for $BASE"

# 1. Create the demo account. If it already exists the API answers 409, which is fine.
curl -s -o /dev/null -X POST "$BASE/api/auth/register" \
  -H "Content-Type: application/json" \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}"

# 2. Log in and pull the access token out of the JSON answer.
TOKEN=$(curl -s -X POST "$BASE/api/auth/login" \
  -H "Content-Type: application/json" \
  -d "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}" \
  | grep -o '"accessToken":"[^"]*"' | cut -d'"' -f4)

if [ -z "$TOKEN" ]; then
  echo "Login failed. Is the server running at $BASE ?"
  exit 1
fi
echo "Logged in as $EMAIL"

# 3. Create links. If one already exists the API answers 409, which is fine.
create_link() { # code url
  curl -s -o /dev/null -X POST "$BASE/api/links" \
    -H "Authorization: Bearer $TOKEN" \
    -H "Content-Type: application/json" \
    -d "{\"url\":\"$2\",\"customCode\":\"$1\"}"
  echo "  link: $BASE/$1"
}

create_link github     "https://github.com/BirtukanTS"
create_link http-guide "https://developer.mozilla.org/en-US/docs/Web/HTTP"
create_link addis      "https://en.wikipedia.org/wiki/Addis_Ababa"
create_link portfolio  "https://github.com/BirtukanTS/url-shortener-api"

# 4. Simulate visitors. The Referer header tells the API where the visitor came from.
visit() { # code times referer(optional)
  for _ in $(seq 1 "$2"); do
    if [ -n "${3:-}" ]; then
      curl -s -o /dev/null -H "Referer: $3" "$BASE/$1"
    else
      curl -s -o /dev/null "$BASE/$1"
    fi
  done
}

echo "Simulating visits..."
visit github     12 "https://www.linkedin.com/feed/"
visit github      5 "https://t.me/channel"
visit github      3
visit http-guide  8 "https://news.ycombinator.com/item?id=1"
visit http-guide  3
visit addis       6 "https://www.google.com/search?q=addis"
visit portfolio  10 "https://www.linkedin.com/in/profile"
visit portfolio   4

echo
echo "Done. About 50 clicks were recorded."
echo "Open $BASE/ and log in with:"
echo "  email:    $EMAIL"
echo "  password: $PASSWORD"
