# Nexora AI

An AI chatbot web application built with **Python**, **Flask**, **HTML**, **CSS**, **JavaScript**, **Groq API**, and **Supabase PostgreSQL**.

## Project Structure

```text
Nexora AI/
├── app.py              # Flask application entry point & API routes
├── config.py           # Environment & model configuration
├── database.py         # Supabase PostgreSQL schema & query helpers
├── requirements.txt    # Python dependencies (including gunicorn)
├── Procfile            # Production web process command
├── render.yaml         # Render deployment blueprint
├── .env.example        # Environment variable template
├── .gitignore          # Git ignore rules
├── static/
│   ├── css/
│   │   └── style.css   # Crisp white & royal indigo stylesheet
│   └── js/
│       └── main.js     # Client-side UI, Markdown renderer & API calls
└── templates/
    └── index.html      # Main HTML template
```

## Run Locally

1. Create `.env` from `.env.example` and add your `GROQ_API_KEY`, `DATABASE_URL`, and `SECRET_KEY`.
2. Install dependencies:
   ```powershell
   pip install -r requirements.txt
   ```
3. Start the server:
   ```powershell
   python app.py
   ```
4. Open `http://127.0.0.1:5000` (or `http://<your-PC-IP>:5000` on the same Wi-Fi).

## Deploy Online (Vercel — Free, No Card Required)

1. Push this project to **GitHub** (already configured with `app.py` and `requirements.txt` for Vercel's Flask preset).
2. Sign in to [Vercel](https://vercel.com/) with GitHub → **Add New... → Project** → import your `nexora-ai` repository.
3. Under **Environment Variables**, add:
   - `GROQ_API_KEY`
   - `DATABASE_URL` (your Supabase Session Pooler URI)
   - `SECRET_KEY` (any strong random string)
4. Click **Deploy**. Once live, open your `https://...vercel.app` URL on mobile and tap **Add to Home Screen**.

## Deploy Online (Render Alternative)

1. Push this project folder to a **GitHub** repository (`.env` is automatically ignored by `.gitignore`).
2. Sign in to [Render](https://render.com/) → **New +** → **Web Service** and connect your GitHub repo.
3. Configure the service:
   - **Runtime:** Python 3
   - **Build Command:** `pip install -r requirements.txt`
   - **Start Command:** `gunicorn app:app --bind 0.0.0.0:$PORT --workers 2 --threads 4 --timeout 120`
4. Add **Environment Variables** in Render:
   - `SECRET_KEY` (generate a strong random string)
   - `GROQ_API_KEY` (recommended: generate a fresh key at `console.groq.com`)
   - `DATABASE_URL` (your Supabase Session Pooler URI)
5. Deploy! Once live, open the `https://...onrender.com` URL on your mobile browser and tap **Add to Home Screen** to use it like an app.
