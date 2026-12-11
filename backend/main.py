"""Small API scaffold for HazardHawk's image inspection workflow."""
import base64
import json
import os
from typing import Annotated

import httpx
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware

app = FastAPI(title="HazardHawk Inspection API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=os.getenv("ALLOWED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173").split(","),
    allow_methods=["GET", "POST"],
    allow_headers=["*"],
)

OLLAMA_URL = os.getenv("OLLAMA_URL", "http://localhost:11434")
OLLAMA_MODEL = os.getenv("OLLAMA_MODEL", "qwen3-vl:8b")
MAX_BYTES = 20 * 1024 * 1024
MAX_VIDEO_FRAMES = 6
MAX_VIDEO_FRAME_BYTES = 8 * 1024 * 1024
MAX_VIDEO_TOTAL_BYTES = 30 * 1024 * 1024
PROMPT = """Inspect this construction-site or real-estate photo for visible safety hazards and property defects. Respond in English only. Return only a JSON object with a one-sentence summary and up to 4 findings. Each finding needs a category, brief description, severity (high, medium, or low), and location. Include clear risks only and state uncertainty when needed. Check trip and fall hazards, wet floors, ladder and scaffold use, PPE, exits, fire extinguishers, wiring, leaks, cracks, and visible structural damage."""
VIDEO_PROMPT = """Review these frames from one construction-site or real-estate inspection video in chronological order. Identify up to 4 distinct visible safety hazards or property defects across the clip; avoid repeating the same finding across frames. Respond in English only. Return only a JSON object with a one-sentence summary and findings. Each finding needs a category, brief description, severity (high, medium, or low), and location. Include an approximate timestamp in the location when it is clear from the supplied frame times. State uncertainty and do not infer conditions that are not visible. Check trip and fall hazards, wet floors, ladder and scaffold use, PPE, exits, fire extinguishers, wiring, leaks, cracks, and visible structural damage."""


async def inspect_with_model(images: list[bytes], prompt: str, timeout_message: str) -> dict:
    payload = {
        "model": OLLAMA_MODEL,
        "messages": [{
            "role": "user",
            "content": prompt,
            "images": [base64.b64encode(content).decode("ascii") for content in images],
        }],
        "stream": False,
        "format": "json",
        "think": False,
        "options": {"temperature": 0.1, "num_predict": 384},
    }
    try:
        async with httpx.AsyncClient(timeout=180) as client:
            response = await client.post(f"{OLLAMA_URL}/api/chat", json=payload)
            response.raise_for_status()
            data = response.json()
    except httpx.ConnectError as exc:
        raise HTTPException(status_code=503, detail="The local AI service isn’t responding. Start Ollama and try again.") from exc
    except httpx.TimeoutException as exc:
        raise HTTPException(status_code=504, detail=timeout_message) from exc
    except httpx.HTTPStatusError as exc:
        raise HTTPException(status_code=502, detail="HazardHawk can’t find its vision model. Check that Qwen 3 is available in Ollama.") from exc
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail="The local AI service couldn’t review this media. Please try again.") from exc

    message = data.get("message", {})
    content_text = message.get("content") or message.get("thinking", "")
    try:
        return json.loads(content_text)
    except json.JSONDecodeError as exc:
        start = content_text.find("{")
        end = content_text.rfind("}")
        try:
            analysis = json.loads(content_text[start:end + 1]) if start >= 0 and end > start else None
        except json.JSONDecodeError:
            analysis = None
        if analysis is not None:
            return analysis
        if not content_text.strip():
            raise HTTPException(status_code=502, detail="The review came back empty. Try uploading the media again.") from exc
        return {"summary": content_text.strip(), "findings": [], "structured": False}


@app.get("/api/health")
async def health():
    try:
        async with httpx.AsyncClient(timeout=3) as client:
            response = await client.get(f"{OLLAMA_URL}/api/tags")
            response.raise_for_status()
            models = response.json().get("models", [])
        available = any(model.get("name") == OLLAMA_MODEL for model in models)
        return {"api": "ok", "ollama": "online", "model": OLLAMA_MODEL, "model_ready": available}
    except httpx.HTTPError:
        return {"api": "ok", "ollama": "offline", "model": OLLAMA_MODEL, "model_ready": False}


@app.post("/api/inspect")
async def inspect(files: Annotated[list[UploadFile], File(description="Site photos to inspect")]):
    if not files:
        raise HTTPException(status_code=400, detail="Choose at least one photo to get started.")
    results = []
    for upload in files:
        if not upload.content_type or not upload.content_type.startswith("image/"):
            raise HTTPException(status_code=415, detail=f"{upload.filename} isn’t an image. Choose a JPG, PNG or WEBP photo.")
        content = await upload.read()
        if len(content) > MAX_BYTES:
            raise HTTPException(status_code=413, detail=f"{upload.filename} is over the 20 MB limit. Choose a smaller photo.")
        analysis = await inspect_with_model([content], PROMPT, "The photo review is taking too long. Try one photo at a time or choose a smaller image.")
        results.append({"filename": upload.filename, "analysis": analysis})
    return {"results": results, "model": OLLAMA_MODEL}


@app.post("/api/inspect-video")
async def inspect_video(
    frames: Annotated[list[UploadFile], File(description="Sampled video frames")],
    filename: Annotated[str, Form()],
    timestamps: Annotated[str, Form()] = "[]",
):
    if not frames:
        raise HTTPException(status_code=400, detail="The video preview didn’t contain any frames. Try another clip.")
    if len(frames) > MAX_VIDEO_FRAMES:
        raise HTTPException(status_code=400, detail="Choose a shorter clip. HazardHawk reviews up to 6 moments per video.")

    image_data = []
    total_bytes = 0
    for frame in frames:
        if not frame.content_type or not frame.content_type.startswith("image/"):
            raise HTTPException(status_code=415, detail="The video preview couldn’t be read. Try another clip.")
        content = await frame.read()
        if len(content) > MAX_VIDEO_FRAME_BYTES:
            raise HTTPException(status_code=413, detail="A video frame is too large to review. Try a lower-resolution clip.")
        total_bytes += len(content)
        image_data.append(content)
    if total_bytes > MAX_VIDEO_TOTAL_BYTES:
        raise HTTPException(status_code=413, detail="This clip is too large to review. Try a lower-resolution video.")

    try:
        frame_times = json.loads(timestamps)
        time_context = ", ".join(f"{float(value):.1f}s" for value in frame_times[:len(image_data)])
    except (TypeError, ValueError, json.JSONDecodeError):
        time_context = ""
    prompt = VIDEO_PROMPT
    if time_context:
        prompt += f"\nFrame times in the same order as the images: {time_context}."
    analysis = await inspect_with_model(image_data, prompt, "The video review is taking too long. Try a shorter clip.")
    return {
        "results": [{"filename": filename, "mediaType": "video", "analysis": analysis}],
        "model": OLLAMA_MODEL,
    }
