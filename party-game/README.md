# Shamiya Game

A party quiz about your friends. The question, photo or video is on the big screen; everyone answers on their phone, which shows the question and choices too.

| Page | Who | What |
| --- | --- | --- |
| `/` | Players | Join with the QR code or 4-letter code, then answer |
| `/host` | You | The big screen |
| `/admin` | You | Questions and answers, approving friends' questions, the friends' link |
| `/add?k=…` | Friends | Add questions, with or without internet |

**Points:** a right answer earns 1000 if instant, sliding to 500 at the buzzer. Sort questions give part of that for each item in the right place.

**Streak:** after 3 fully right answers in a row, each further right answer is worth 1.15x until the player misses one.

## Run and test

```bash
npm install
npm run dev          # http://localhost:8888, password "test"
npm test             # API checks
node test/e2e.mjs    # full browser run (needs Playwright)
```

## Hosting

Netlify: static files in `public/`, one function in `netlify/functions/api.mjs`, data in Netlify Blobs.
Set `ADMIN_PASSWORD` in the site's environment variables. Changing it (then redeploying) signs everyone out.
Photos and questions are stored in Netlify, never in this repository.
