import os
from pathlib import Path
import secrets

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent
INSTANCE_DIR = BASE_DIR / "instance"

# Load environment variables from project root .env file
load_dotenv(BASE_DIR / ".env")


class Config:
    """Base application configuration."""

    SECRET_KEY = os.environ.get("SECRET_KEY") or secrets.token_hex(32)
    DATABASE_PATH = os.environ.get("DATABASE_PATH", str(INSTANCE_DIR / "nexora.db"))
    DATABASE_URL = os.environ.get("DATABASE_URL", "").strip()
    GROQ_API_KEY = os.environ.get("GROQ_API_KEY", "").strip()
    DEFAULT_GROQ_MODEL = "openai/gpt-oss-120b"
    GROQ_MODEL_MAP = {
        "Nexora Core": "openai/gpt-oss-120b",
        "Nexora Studio": "qwen/qwen3.8-27b",
        "Nexora Swift": "openai/gpt-oss-20b",
    }
