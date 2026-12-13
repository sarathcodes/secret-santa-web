# Secret Santa Web App (5 Families, £10 Budget)

A zero-dependency Node.js web app where your 15 friends open **one shared link**, identify themselves, and privately unwrap their Secret Santa. Nobody can ever draw anyone in their own family.

## Free Public Cloud Deployment (Render + Upstash Redis)

Free cloud instances sleep when idle, so pairing **Render (Free Web Service)** with **Upstash Redis (Free Tier)** keeps everyone's matches saved permanently — even if the server restarts.

### 1. Create a Free Upstash Redis Database (1 minute)
1. Sign up free at [upstash.com](https://upstash.com) and click **Create Database** (choose any nearby region).
2. Copy two values from the database page:
   - `UPSTASH_REDIS_REST_URL`
   - `UPSTASH_REDIS_REST_TOKEN`

### 2. Deploy Free on Render (2 minutes)
1. Push this folder to a GitHub repository.
2. Go to [render.com](https://render.com) → **New** → **Blueprint** (or **Web Service**) and connect your repo.
   - `render.yaml` is already included, so Render auto-selects the **Free** plan and `npm start`.
3. Add these environment variables in Render:
   - `ADMIN_KEY` — your organizer password (default: `santa2026`)
   - `UPSTASH_REDIS_REST_URL` — from Step 1
   - `UPSTASH_REDIS_REST_TOKEN` — from Step 1
4. Click **Deploy** and share your `https://<your-app>.onrender.com` link with your 15 friends!

## Run Locally

```bash
npm start
```

Open `http://localhost:3000`. Without Redis env vars set, it automatically saves to `./data/state.json`.
