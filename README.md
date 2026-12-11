# HazardHawk

HazardHawk is a starter for visual safety inspections across industrial sites and real estate. The current build includes a simple photo inspection page and a small FastAPI endpoint that sends uploaded images to a local Ollama vision model.

## Run the dashboard

Serve the project root on port 5173, then open `http://localhost:5173`. Serving over HTTP lets the browser call the local API.

```bash
python3 -m http.server 5173
```

## Run the API

Install the packages in `backend/requirements.txt`, start Ollama, and pull the Qwen vision model. The default is `qwen3-vl:8b` (about 6.2 GB); Qwen3-VL requires Ollama 0.12.7 or newer. The model can be changed with `OLLAMA_MODEL`.

```bash
ollama pull qwen3-vl:8b
python3 -m venv .venv
source .venv/bin/activate
pip install -r backend/requirements.txt
uvicorn backend.main:app --reload --port 8000
```

Keep Ollama and the API running while using the app. Set `OLLAMA_URL`, `OLLAMA_MODEL`, or `ALLOWED_ORIGINS` if your local setup differs.

API endpoints: `GET /api/health` reports whether Ollama is online and the configured model is installed. `POST /api/inspect` accepts one or more images as multipart field `files`, sends each image to Ollama's vision chat endpoint, and returns a JSON summary and hazard findings.
