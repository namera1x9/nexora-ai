import os
import re

from flask import Flask, current_app, jsonify, render_template, request, session
from groq import (
    APIConnectionError,
    APIStatusError,
    AuthenticationError,
    Groq,
    RateLimitError,
)
import psycopg
from werkzeug.security import check_password_hash, generate_password_hash

from config import Config
import database

SYSTEM_INSTRUCTION = (
    "You are Nexora AI, an intelligent, helpful, and thoughtful AI assistant. "
    "Always detect and reply in the exact same language and script the user uses "
    "(for example: if the user asks in English, reply in English; if in Roman Urdu or Roman Hindi, "
    "reply naturally in Roman Urdu/Hindi; if in Urdu script, reply in Urdu script; if in any other language, "
    "reply in that same language), unless the user explicitly asks for another language. "
    "Provide clear, accurate, and well-structured responses."
)

MAX_HISTORY_MESSAGES = 30
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _get_current_user() -> dict | None:
    """Return the signed-in user dict from the session cookie, or None."""
    user_id = session.get("user_id")
    if not user_id:
        return None
    try:
        user = database.get_user_by_id(user_id)
    except (psycopg.Error, RuntimeError):
        return None
    if user is None:
        session.pop("user_id", None)
    return user


def _resolve_model_id(ui_model: str) -> str:
    """Map a Nexora UI mode label to a supported Groq model ID."""
    model_map = current_app.config.get("GROQ_MODEL_MAP", {})
    default_model = current_app.config.get("DEFAULT_GROQ_MODEL", "openai/gpt-oss-120b")
    return model_map.get(ui_model, default_model)


def _format_user_turn_text(text: str, attachments: list) -> str:
    """Combine user prompt text with attachment metadata context when present."""
    clean_text = (text or "").strip()
    if not isinstance(attachments, list) or not attachments:
        return clean_text

    names = [
        str(item.get("name", "")).strip()
        for item in attachments
        if isinstance(item, dict) and str(item.get("name", "")).strip()
    ]
    if not names:
        return clean_text

    attachment_note = f"[Attached files: {', '.join(names)}]"
    return f"{clean_text}\n\n{attachment_note}" if clean_text else attachment_note


def _build_chat_title(message: str, attachments: list) -> str:
    """Generate a concise conversation title from the first user turn."""
    base = (message or "").strip()
    if not base and isinstance(attachments, list) and attachments:
        first = attachments[0]
        if isinstance(first, dict):
            base = str(first.get("name", "")).strip()
    if not base:
        return "New Chat"
    return f"{base[:42]}..." if len(base) > 42 else base


def _build_groq_messages(
    history: list, message: str, attachments: list
) -> list[dict[str, str]]:
    """Build chat messages list from system prompt, prior history, and new turn."""
    messages: list[dict[str, str]] = [
        {"role": "system", "content": SYSTEM_INSTRUCTION}
    ]

    if isinstance(history, list):
        for entry in history[-MAX_HISTORY_MESSAGES:]:
            if not isinstance(entry, dict):
                continue
            raw_role = entry.get("role")
            role = "assistant" if raw_role in ("assistant", "model") else "user"
            turn_text = _format_user_turn_text(
                entry.get("text", ""),
                entry.get("attachments", []) if role == "user" else [],
            )
            if not turn_text:
                continue
            messages.append({"role": role, "content": turn_text})

    current_turn_text = _format_user_turn_text(message, attachments)
    messages.append({"role": "user", "content": current_turn_text})
    return messages


def _friendly_api_error(exc: APIStatusError) -> tuple[str, int]:
    """Convert a Groq APIStatusError into a safe, user-friendly message and status."""
    status_code = getattr(exc, "status_code", None)
    if status_code in (401, 403):
        return (
            "Authentication with the Groq API failed. Please check your GROQ_API_KEY in .env.",
            502,
        )
    if status_code == 429:
        return (
            "The AI service is currently busy or rate-limited. Please wait a moment and try again.",
            429,
        )
    if status_code == 404:
        return (
            "The selected AI model is currently unavailable. Please try another mode.",
            502,
        )
    if status_code == 400:
        return (
            "The AI service could not process that request. Please adjust your message and try again.",
            400,
        )
    return (
        "The AI service returned an unexpected error. Please try again shortly.",
        502,
    )


def create_app() -> Flask:
    """Create and configure the Flask application instance."""
    app = Flask(__name__, instance_relative_config=True)
    app.config.from_object(Config)

    if app.config.get("DATABASE_URL"):
        try:
            database.init_db()
        except Exception:
            app.logger.exception("Failed to initialize Supabase database schema")

    @app.route("/")
    def index():
        return render_template("index.html", current_user=_get_current_user())

    @app.route("/health", methods=["GET"])
    def health():
        return jsonify({"status": "ok"}), 200

    # -------------------------------------------------------------------------
    # Authentication Endpoints
    # -------------------------------------------------------------------------

    @app.route("/api/auth/register", methods=["POST"])
    def register():
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict):
            return jsonify({"error": "Invalid JSON request payload."}), 400

        name = str(payload.get("name") or "").strip()
        email = str(payload.get("email") or "").strip().lower()
        password = str(payload.get("password") or "")

        if len(name) < 2 or len(name) > 60:
            return jsonify({"error": "Please enter your name (2–60 characters)."}), 400
        if not EMAIL_RE.match(email) or len(email) > 120:
            return jsonify({"error": "Please enter a valid email address."}), 400
        if len(password) < 6 or len(password) > 128:
            return jsonify({"error": "Password must be at least 6 characters long."}), 400

        password_hash = generate_password_hash(password)
        try:
            user = database.create_user(name, email, password_hash)
        except ValueError as exc:
            return jsonify({"error": str(exc)}), 409
        except (psycopg.Error, RuntimeError):
            app.logger.exception("Failed to register user")
            return jsonify({"error": "Unable to create account right now."}), 500

        session.permanent = True
        session["user_id"] = user["id"]
        return jsonify({"user": user}), 201

    @app.route("/api/auth/login", methods=["POST"])
    def login():
        payload = request.get_json(silent=True)
        if not isinstance(payload, dict):
            return jsonify({"error": "Invalid JSON request payload."}), 400

        email = str(payload.get("email") or "").strip().lower()
        password = str(payload.get("password") or "")

        if not email or not password:
            return jsonify({"error": "Please enter both email and password."}), 400

        try:
            user_row = database.get_user_by_email(email)
        except (psycopg.Error, RuntimeError):
            app.logger.exception("Failed to look up user during login")
            return jsonify({"error": "Unable to sign in right now."}), 500

        if not user_row or not check_password_hash(user_row["password_hash"], password):
            return jsonify({"error": "Invalid email or password."}), 401

        session.permanent = True
        session["user_id"] = user_row["id"]
        safe_user = {
            "id": user_row["id"],
            "name": user_row["name"],
            "email": user_row["email"],
            "created_at": user_row.get("created_at"),
        }
        return jsonify({"user": safe_user})

    @app.route("/api/auth/logout", methods=["POST"])
    def logout():
        session.clear()
        return jsonify({"logged_out": True})

    @app.route("/api/auth/me", methods=["GET"])
    def current_user_info():
        return jsonify({"user": _get_current_user()})

    @app.route("/api/auth/profile", methods=["PATCH"])
    def update_profile():
        user = _get_current_user()
        if user is None:
            return jsonify({"error": "Please sign in to continue."}), 401

        payload = request.get_json(silent=True)
        if not isinstance(payload, dict):
            return jsonify({"error": "Invalid JSON request payload."}), 400

        name = str(payload.get("name") or "").strip()
        if len(name) < 2 or len(name) > 60:
            return jsonify({"error": "Display name must be 2–60 characters."}), 400

        try:
            updated = database.update_user_name(user["id"], name)
        except (psycopg.Error, RuntimeError):
            app.logger.exception("Failed to update user profile")
            return jsonify({"error": "Unable to update profile right now."}), 500

        return jsonify({"user": updated})

    # -------------------------------------------------------------------------
    # Per-User Conversations & Chat Endpoints
    # -------------------------------------------------------------------------

    @app.route("/api/chats", methods=["GET"])
    def get_chats():
        user = _get_current_user()
        if user is None:
            return jsonify({"error": "Please sign in to continue."}), 401

        try:
            chats = database.list_conversations(user["id"])
            return jsonify({"chats": chats})
        except (psycopg.Error, RuntimeError):
            app.logger.exception("Failed to load conversations from Supabase")
            return jsonify({"error": "Unable to load chat history from database."}), 500

    @app.route("/api/chats", methods=["DELETE"])
    def delete_all_chats():
        user = _get_current_user()
        if user is None:
            return jsonify({"error": "Please sign in to continue."}), 401

        try:
            database.clear_all_conversations(user["id"])
            return jsonify({"cleared": True})
        except (psycopg.Error, RuntimeError):
            app.logger.exception("Failed to clear conversations from Supabase")
            return jsonify({"error": "Unable to clear chat history."}), 500

    @app.route("/api/chats/<chat_id>", methods=["GET"])
    def get_chat(chat_id: str):
        user = _get_current_user()
        if user is None:
            return jsonify({"error": "Please sign in to continue."}), 401

        try:
            chat = database.get_conversation_with_messages(chat_id, user["id"])
            if chat is None:
                return jsonify({"error": "Conversation not found."}), 404
            return jsonify({"chat": chat})
        except (psycopg.Error, RuntimeError):
            app.logger.exception("Failed to fetch conversation %s", chat_id)
            return jsonify({"error": "Unable to load conversation."}), 500

    @app.route("/api/chats/<chat_id>", methods=["DELETE"])
    def remove_chat(chat_id: str):
        user = _get_current_user()
        if user is None:
            return jsonify({"error": "Please sign in to continue."}), 401

        try:
            deleted = database.delete_conversation(chat_id, user["id"])
            if not deleted:
                return jsonify({"error": "Conversation not found."}), 404
            return jsonify({"deleted": True})
        except (psycopg.Error, RuntimeError):
            app.logger.exception("Failed to delete conversation %s", chat_id)
            return jsonify({"error": "Unable to delete conversation."}), 500

    @app.route("/api/chat", methods=["POST"])
    def chat():
        user = _get_current_user()
        if user is None:
            return jsonify({"error": "Please sign in to continue."}), 401

        payload = request.get_json(silent=True)
        if not isinstance(payload, dict):
            return jsonify({"error": "Invalid JSON request payload."}), 400

        message = str(payload.get("message") or "").strip()
        chat_id = payload.get("chat_id")
        if isinstance(chat_id, str):
            chat_id = chat_id.strip() or None
        else:
            chat_id = None

        attachments = payload.get("attachments") or []
        ui_model = str(payload.get("model") or "Nexora Core").strip()

        if not message and not attachments:
            return jsonify({"error": "Please enter a message before sending."}), 400

        api_key = app.config.get("GROQ_API_KEY", "")
        if not api_key:
            return (
                jsonify(
                    {
                        "error": (
                            "Groq API key is not configured on the server. "
                            "Please add GROQ_API_KEY to your .env file."
                        )
                    }
                ),
                500,
            )

        if chat_id is not None:
            try:
                existing = database.get_conversation(chat_id, user["id"])
                if existing is None:
                    return jsonify({"error": "Conversation not found."}), 404
                history = database.get_conversation_messages(
                    chat_id, user["id"], limit=MAX_HISTORY_MESSAGES
                )
            except (psycopg.Error, RuntimeError):
                app.logger.exception("Failed to read conversation history from Supabase")
                return jsonify({"error": "Database error while loading conversation."}), 500
        else:
            history = payload.get("history") or []

        model_id = _resolve_model_id(ui_model)
        messages = _build_groq_messages(history, message, attachments)

        try:
            client = Groq(api_key=api_key)
            completion = client.chat.completions.create(
                model=model_id,
                messages=messages,
                temperature=0.7,
                max_tokens=4096,
            )
            reply_text = ""
            if getattr(completion, "choices", None):
                reply_text = (completion.choices[0].message.content or "").strip()

            if not reply_text:
                return (
                    jsonify(
                        {
                            "error": (
                                "Nexora AI did not return a response for that prompt. "
                                "Please try rephrasing your request."
                            )
                        }
                    ),
                    502,
                )
        except AuthenticationError:
            app.logger.warning("Groq AuthenticationError")
            return (
                jsonify(
                    {
                        "error": "Authentication with the Groq API failed. Please check your GROQ_API_KEY in .env."
                    }
                ),
                502,
            )
        except RateLimitError:
            app.logger.warning("Groq RateLimitError")
            return (
                jsonify(
                    {
                        "error": "The AI service is currently busy or rate-limited. Please wait a moment and try again."
                    }
                ),
                429,
            )
        except APIConnectionError:
            app.logger.warning("Groq APIConnectionError")
            return (
                jsonify(
                    {
                        "error": "Could not connect to the AI service. Please check your internet connection and try again."
                    }
                ),
                502,
            )
        except APIStatusError as exc:
            app.logger.warning("Groq APIStatusError (%s): %s", getattr(exc, "status_code", "?"), exc)
            friendly_msg, http_status = _friendly_api_error(exc)
            return jsonify({"error": friendly_msg}), http_status
        except Exception:
            app.logger.exception("Unexpected error while generating Groq response")
            return (
                jsonify(
                    {
                        "error": "Unable to reach the AI service right now. Please try again."
                    }
                ),
                502,
            )

        title = _build_chat_title(message, attachments)
        try:
            saved_conv = database.save_chat_turn(
                user_id=user["id"],
                conversation_id=chat_id,
                title=title,
                ui_model=ui_model,
                user_text=message,
                assistant_text=reply_text,
                attachments=attachments,
            )
        except (psycopg.Error, RuntimeError, ValueError, LookupError):
            app.logger.exception("Failed to save chat turn to Supabase")
            return (
                jsonify(
                    {
                        "error": "AI replied, but saving the conversation to the database failed."
                    }
                ),
                500,
            )

        return jsonify(
            {
                "chat_id": saved_conv["id"],
                "title": saved_conv["title"],
                "group": saved_conv["group"],
                "reply": reply_text,
                "model": ui_model,
                "model_id": model_id,
            }
        )

    return app


app = create_app()


if __name__ == "__main__":
    host = os.environ.get("HOST", "0.0.0.0")
    port = int(os.environ.get("PORT", "5000"))
    debug = os.environ.get("FLASK_DEBUG", "false").lower() == "true"
    app.run(host=host, port=port, debug=debug)
