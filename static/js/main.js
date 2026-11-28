(() => {
    "use strict";

    const STORAGE_KEY = "nexora_ai_ui_state_v1";

    const DEFAULT_SETTINGS = {
        displayName: "Nexora User",
        workspaceLabel: "Local Workspace",
        enterToSend: true,
        compactMode: false
    };

    const state = {
        user: null,
        authMode: "login",
        chats: [],
        activeChatId: null,
        selectedModel: "Nexora Core",
        attachments: [],
        isResponding: false,
        searchQuery: "",
        settings: { ...DEFAULT_SETTINGS }
    };

    // DOM Elements
    const el = {
        authScreen: document.getElementById("authScreen"),
        authTitle: document.getElementById("authTitle"),
        authSubtitle: document.getElementById("authSubtitle"),
        authTabLogin: document.getElementById("authTabLogin"),
        authTabRegister: document.getElementById("authTabRegister"),
        authErrorBox: document.getElementById("authErrorBox"),
        authForm: document.getElementById("authForm"),
        authNameField: document.getElementById("authNameField"),
        authNameInput: document.getElementById("authNameInput"),
        authEmailInput: document.getElementById("authEmailInput"),
        authPasswordInput: document.getElementById("authPasswordInput"),
        authTogglePassword: document.getElementById("authTogglePassword"),
        authSubmitBtn: document.getElementById("authSubmitBtn"),
        appShell: document.getElementById("appShell"),
        sidebar: document.getElementById("sidebar"),
        sidebarBackdrop: document.getElementById("sidebarBackdrop"),
        sidebarCollapseBtn: document.getElementById("sidebarCollapseBtn"),
        sidebarOpenBtn: document.getElementById("sidebarOpenBtn"),
        brandHome: document.getElementById("brandHome"),
        newChatBtn: document.getElementById("newChatBtn"),
        mobileNewChatBtn: document.getElementById("mobileNewChatBtn"),
        historySearchInput: document.getElementById("historySearchInput"),
        historyList: document.getElementById("historyList"),
        historyCount: document.getElementById("historyCount"),
        settingsBtn: document.getElementById("settingsBtn"),
        userProfileBtn: document.getElementById("userProfileBtn"),
        profilePopover: document.getElementById("profilePopover"),
        popoverEditProfile: document.getElementById("popoverEditProfile"),
        popoverShortcuts: document.getElementById("popoverShortcuts"),
        popoverClearChats: document.getElementById("popoverClearChats"),
        popoverLogoutBtn: document.getElementById("popoverLogoutBtn"),
        userAvatar: document.getElementById("userAvatar"),
        userName: document.getElementById("userName"),
        userPlan: document.getElementById("userPlan"),
        modelSelectorBtn: document.getElementById("modelSelectorBtn"),
        selectedModelLabel: document.getElementById("selectedModelLabel"),
        modelDropdown: document.getElementById("modelDropdown"),
        chatViewport: document.getElementById("chatViewport"),
        welcomeState: document.getElementById("welcomeState"),
        messagesContainer: document.getElementById("messagesContainer"),
        composerForm: document.getElementById("composerForm"),
        attachmentsBar: document.getElementById("attachmentsBar"),
        messageInput: document.getElementById("messageInput"),
        fileInput: document.getElementById("fileInput"),
        attachBtn: document.getElementById("attachBtn"),
        sendBtn: document.getElementById("sendBtn"),
        settingsDialog: document.getElementById("settingsDialog"),
        closeSettingsBtn: document.getElementById("closeSettingsBtn"),
        cancelSettingsBtn: document.getElementById("cancelSettingsBtn"),
        saveSettingsBtn: document.getElementById("saveSettingsBtn"),
        displayNameInput: document.getElementById("displayNameInput"),
        workspaceLabelInput: document.getElementById("workspaceLabelInput"),
        enterToSendToggle: document.getElementById("enterToSendToggle"),
        compactModeToggle: document.getElementById("compactModeToggle"),
        clearAllHistoryBtn: document.getElementById("clearAllHistoryBtn"),
        shortcutsDialog: document.getElementById("shortcutsDialog"),
        closeShortcutsBtn: document.getElementById("closeShortcutsBtn"),
        toastContainer: document.getElementById("toastContainer")
    };

    // =========================================================================
    // Preferences & Database Sync
    // =========================================================================

    function loadState() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (!raw) return;
            const parsed = JSON.parse(raw);
            state.selectedModel = parsed.selectedModel || "Nexora Core";
            state.settings = { ...DEFAULT_SETTINGS, ...(parsed.settings || {}) };
        } catch {
            // Keep default UI preferences
        }
    }

    function saveState() {
        try {
            localStorage.setItem(
                STORAGE_KEY,
                JSON.stringify({
                    selectedModel: state.selectedModel,
                    settings: state.settings
                })
            );
        } catch {
            // Ignore storage quota errors
        }
    }

    function loadBootstrapUser() {
        try {
            const node = document.getElementById("nexoraUserData");
            if (!node) return null;
            const parsed = JSON.parse(node.textContent || "null");
            return parsed && parsed.id ? parsed : null;
        } catch {
            return null;
        }
    }

    function setAuthMode(mode) {
        state.authMode = mode === "register" ? "register" : "login";
        const isRegister = state.authMode === "register";

        el.authTabLogin.classList.toggle("is-active", !isRegister);
        el.authTabLogin.setAttribute("aria-selected", String(!isRegister));
        el.authTabRegister.classList.toggle("is-active", isRegister);
        el.authTabRegister.setAttribute("aria-selected", String(isRegister));

        el.authNameField.hidden = !isRegister;
        el.authNameInput.required = isRegister;
        el.authPasswordInput.autocomplete = isRegister ? "new-password" : "current-password";
        el.authTitle.textContent = isRegister ? "Create your account" : "Welcome to Nexora AI";
        el.authSubtitle.textContent = isRegister
            ? "Create an account to save your private chat history"
            : "Sign in to access your private chats across devices";
        el.authSubmitBtn.textContent = isRegister ? "Create Account" : "Sign In";
        el.authErrorBox.hidden = true;
        el.authErrorBox.textContent = "";
    }

    function showAuthError(message) {
        el.authErrorBox.textContent = message;
        el.authErrorBox.hidden = false;
    }

    function syncAuthUI() {
        const isLoggedIn = Boolean(state.user && state.user.id);
        el.authScreen.hidden = isLoggedIn;
        el.appShell.hidden = !isLoggedIn;
        applyProfileAndSettings();
    }

    function handleUnauthorized(message) {
        state.user = null;
        state.chats = [];
        state.activeChatId = null;
        state.attachments = [];
        closeAllDropdowns();
        syncAuthUI();
        renderHistory();
        renderMessages();
        if (message) {
            showAuthError(message);
        }
    }

    async function handleAuthSubmit(event) {
        event.preventDefault();
        el.authErrorBox.hidden = true;

        const isRegister = state.authMode === "register";
        const name = el.authNameInput.value.trim();
        const email = el.authEmailInput.value.trim();
        const password = el.authPasswordInput.value;

        if (isRegister && name.length < 2) {
            showAuthError("Please enter your full name (at least 2 characters).");
            return;
        }
        if (!email) {
            showAuthError("Please enter your email address.");
            return;
        }
        if (password.length < 6) {
            showAuthError("Password must be at least 6 characters long.");
            return;
        }

        el.authSubmitBtn.disabled = true;
        el.authSubmitBtn.textContent = isRegister ? "Creating Account..." : "Signing In...";

        try {
            const endpoint = isRegister ? "/api/auth/register" : "/api/auth/login";
            const body = isRegister ? { name, email, password } : { email, password };
            const response = await fetch(endpoint, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body)
            });
            const data = await response.json().catch(() => ({}));
            if (!response.ok || !data.user) {
                throw new Error(data.error || "Authentication failed. Please try again.");
            }

            state.user = data.user;
            state.chats = [];
            state.activeChatId = null;
            el.authForm.reset();
            syncAuthUI();
            renderHistory();
            renderMessages();
            await fetchChats();
            showToast(`Welcome, ${state.user.name}`);
            el.messageInput.focus();
        } catch (error) {
            showAuthError(error.message || "Unable to sign in right now.");
        } finally {
            el.authSubmitBtn.disabled = false;
            el.authSubmitBtn.textContent =
                state.authMode === "register" ? "Create Account" : "Sign In";
        }
    }

    async function handleLogout() {
        closeAllDropdowns();
        try {
            await fetch("/api/auth/logout", { method: "POST" });
        } catch {
            // Proceed with local sign-out state reset
        }
        state.user = null;
        state.chats = [];
        state.activeChatId = null;
        state.attachments = [];
        setAuthMode("login");
        syncAuthUI();
        renderHistory();
        renderMessages();
        showToast("Signed out");
    }

    async function fetchChats() {
        if (!state.user) return;
        try {
            const response = await fetch("/api/chats");
            const data = await response.json().catch(() => ({}));
            if (response.status === 401) {
                handleUnauthorized("Please sign in to view your chats.");
                return;
            }
            if (!response.ok || !Array.isArray(data.chats)) {
                throw new Error(data.error || "Unable to load chat history.");
            }
            state.chats = data.chats.map((chat) => ({
                ...chat,
                messages: null
            }));
            renderHistory();
        } catch (error) {
            showToast(error.message || "Unable to load chat history.");
        }
    }

    // =========================================================================
    // Helpers
    // =========================================================================

    function isMobileOrTablet() {
        return window.matchMedia("(max-width: 1024px)").matches;
    }

    function formatFileSize(bytes) {
        if (!Number.isFinite(bytes) || bytes < 1024) return `${bytes || 0} B`;
        if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
        return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    }

    function getInitials(name) {
        const parts = (name || "NX").trim().split(/\s+/).filter(Boolean);
        if (parts.length === 0) return "NX";
        if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
        return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
    }

    function showToast(message) {
        const toast = document.createElement("div");
        toast.className = "toast";
        toast.textContent = message;
        el.toastContainer.appendChild(toast);

        window.setTimeout(() => {
            toast.remove();
        }, 2800);
    }

    function createNexoraMiniSvg() {
        const svgNS = "http://www.w3.org/2000/svg";
        const svg = document.createElementNS(svgNS, "svg");
        svg.setAttribute("viewBox", "0 0 24 24");
        svg.setAttribute("fill", "none");

        const path = document.createElementNS(svgNS, "path");
        path.setAttribute("d", "M6.5 18V6L17.5 18V6");
        path.setAttribute("stroke", "#4F46E5");
        path.setAttribute("stroke-width", "2.2");
        path.setAttribute("stroke-linecap", "round");
        path.setAttribute("stroke-linejoin", "round");

        svg.appendChild(path);
        return svg;
    }

    function createIconSvg(paths, viewBox = "0 0 24 24") {
        const svgNS = "http://www.w3.org/2000/svg";
        const svg = document.createElementNS(svgNS, "svg");
        svg.setAttribute("viewBox", viewBox);
        svg.setAttribute("fill", "none");
        svg.setAttribute("stroke", "currentColor");
        svg.setAttribute("stroke-width", "1.8");
        svg.setAttribute("stroke-linecap", "round");
        svg.setAttribute("stroke-linejoin", "round");
        svg.setAttribute("aria-hidden", "true");

        paths.forEach((d) => {
            const p = document.createElementNS(svgNS, "path");
            p.setAttribute("d", d);
            svg.appendChild(p);
        });

        return svg;
    }

    // =========================================================================
    // Rendering
    // =========================================================================

    function applyProfileAndSettings() {
        const displayName = state.user?.name || state.settings.displayName || "Nexora User";
        const subLabel = state.user?.email || state.settings.workspaceLabel || "Private Account";

        el.userName.textContent = displayName;
        el.userPlan.textContent = subLabel;
        el.userAvatar.textContent = getInitials(displayName);
        el.appShell.classList.toggle("compact-mode", Boolean(state.settings.compactMode));

        el.selectedModelLabel.textContent = state.selectedModel;
        el.modelDropdown.querySelectorAll(".model-option").forEach((opt) => {
            const selected = opt.dataset.model === state.selectedModel;
            opt.classList.toggle("is-selected", selected);
            opt.setAttribute("aria-selected", String(selected));
        });
    }

    function renderHistory() {
        const query = state.searchQuery.trim().toLowerCase();
        const filtered = state.chats.filter((chat) =>
            chat.title.toLowerCase().includes(query)
        );

        el.historyCount.textContent = String(state.chats.length);
        el.historyList.replaceChildren();

        if (filtered.length === 0) {
            const empty = document.createElement("div");
            empty.className = "history-empty";
            empty.textContent = query
                ? "No matching chats found."
                : "No conversations yet. Start a new chat above.";
            el.historyList.appendChild(empty);
            return;
        }

        const groups = new Map();
        filtered.forEach((chat) => {
            const groupName = chat.group || "Today";
            if (!groups.has(groupName)) groups.set(groupName, []);
            groups.get(groupName).push(chat);
        });

        groups.forEach((chatsInGroup, groupLabel) => {
            const labelEl = document.createElement("div");
            labelEl.className = "history-group-label";
            labelEl.textContent = groupLabel;
            el.historyList.appendChild(labelEl);

            chatsInGroup.forEach((chat) => {
                const row = document.createElement("div");
                row.className = "history-item";
                if (chat.id === state.activeChatId) {
                    row.classList.add("is-active");
                }

                const selectBtn = document.createElement("button");
                selectBtn.type = "button";
                selectBtn.className = "history-item-btn";
                selectBtn.title = chat.title;
                selectBtn.appendChild(
                    createIconSvg([
                        "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"
                    ])
                );
                selectBtn.firstChild.classList.add("history-item-icon");

                const titleSpan = document.createElement("span");
                titleSpan.className = "history-item-title";
                titleSpan.textContent = chat.title;
                selectBtn.appendChild(titleSpan);

                selectBtn.addEventListener("click", () => {
                    selectChat(chat.id);
                });

                const actions = document.createElement("div");
                actions.className = "history-item-actions";

                const deleteBtn = document.createElement("button");
                deleteBtn.type = "button";
                deleteBtn.className = "history-action-btn delete";
                deleteBtn.setAttribute("aria-label", `Delete ${chat.title}`);
                deleteBtn.title = "Delete chat";
                deleteBtn.appendChild(
                    createIconSvg(["M3 6h18", "M19 6l-1 14H6L5 6", "M10 11v6", "M14 11v6"])
                );
                deleteBtn.addEventListener("click", (event) => {
                    event.stopPropagation();
                    deleteChat(chat.id);
                });

                actions.appendChild(deleteBtn);
                row.append(selectBtn, actions);
                el.historyList.appendChild(row);
            });
        });
    }

    function renderAttachments() {
        el.attachmentsBar.replaceChildren();
        el.attachmentsBar.hidden = state.attachments.length === 0;

        state.attachments.forEach((item, index) => {
            const chip = document.createElement("div");
            chip.className = "attachment-chip";

            const nameSpan = document.createElement("span");
            nameSpan.className = "attachment-chip-name";
            nameSpan.textContent = item.name;
            nameSpan.title = item.name;

            const sizeSpan = document.createElement("span");
            sizeSpan.className = "attachment-chip-size";
            sizeSpan.textContent = formatFileSize(item.size);

            const removeBtn = document.createElement("button");
            removeBtn.type = "button";
            removeBtn.className = "attachment-remove-btn";
            removeBtn.setAttribute("aria-label", `Remove ${item.name}`);
            removeBtn.textContent = "×";
            removeBtn.addEventListener("click", () => {
                state.attachments.splice(index, 1);
                renderAttachments();
                updateSendButtonState();
            });

            chip.append(nameSpan, sizeSpan, removeBtn);
            el.attachmentsBar.appendChild(chip);
        });
    }

    async function dataUrlToBlob(imageUrl) {
        const res = await fetch(imageUrl);
        return res.blob();
    }

    function createGeneratedImageCard(imageUrl) {
        const card = document.createElement("div");
        card.className = "generated-image-card";

        const stage = document.createElement("div");
        stage.className = "generated-image-stage";

        const img = document.createElement("img");
        img.className = "generated-image";
        img.alt = "Generated AI image";
        img.src = imageUrl;

        stage.appendChild(img);

        const footer = document.createElement("div");
        footer.className = "generated-image-footer";

        const shareBtn = document.createElement("button");
        shareBtn.type = "button";
        shareBtn.className = "generated-image-btn";
        shareBtn.appendChild(
            createIconSvg([
                "M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8",
                "M16 6l-4-4-4 4",
                "M12 2v13"
            ])
        );
        const shareLabel = document.createElement("span");
        shareLabel.textContent = "Share";
        shareBtn.appendChild(shareLabel);

        shareBtn.addEventListener("click", async () => {
            try {
                const blob = await dataUrlToBlob(imageUrl);
                const file = new File([blob], "nexora-ai-image.jpg", {
                    type: blob.type || "image/jpeg"
                });

                if (
                    navigator.share &&
                    navigator.canShare &&
                    navigator.canShare({ files: [file] })
                ) {
                    await navigator.share({
                        title: "Nexora AI Image",
                        files: [file]
                    });
                    return;
                }

                if (navigator.clipboard && window.ClipboardItem) {
                    const pngBlob = await new Promise((resolve) => {
                        const canvas = document.createElement("canvas");
                        const tempImg = new Image();
                        tempImg.onload = () => {
                            canvas.width = tempImg.naturalWidth || 1024;
                            canvas.height = tempImg.naturalHeight || 1024;
                            canvas.getContext("2d").drawImage(tempImg, 0, 0);
                            canvas.toBlob(resolve, "image/png");
                        };
                        tempImg.src = imageUrl;
                    });
                    if (pngBlob) {
                        await navigator.clipboard.write([
                            new ClipboardItem({ "image/png": pngBlob })
                        ]);
                        showToast("Image copied to clipboard — paste anywhere to share!");
                        return;
                    }
                }

                showToast("Use Download to save and share this image.");
            } catch (err) {
                if (err && err.name === "AbortError") return;
                showToast("Unable to share right now — use Download instead.");
            }
        });

        const downloadBtn = document.createElement("button");
        downloadBtn.type = "button";
        downloadBtn.className = "generated-image-btn primary";
        downloadBtn.appendChild(
            createIconSvg([
                "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4",
                "M7 10l5 5 5-5",
                "M12 15V3"
            ])
        );
        const dlLabel = document.createElement("span");
        dlLabel.textContent = "Download";
        downloadBtn.appendChild(dlLabel);

        downloadBtn.addEventListener("click", async () => {
            try {
                const blob = await dataUrlToBlob(imageUrl);
                const objectUrl = URL.createObjectURL(blob);
                const anchor = document.createElement("a");
                anchor.href = objectUrl;
                anchor.download = `nexora-ai-${Date.now()}.jpg`;
                document.body.appendChild(anchor);
                anchor.click();
                anchor.remove();
                window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
                showToast("Image downloaded");
            } catch {
                showToast("Unable to download image.");
            }
        });

        footer.append(shareBtn, downloadBtn);
        card.append(stage, footer);
        return card;
    }

    function createCopyButton(textToCopy) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "msg-action-btn";
        btn.appendChild(
            createIconSvg([
                "M9 9h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2V11a2 2 0 0 1 2-2z",
                "M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"
            ])
        );
        const label = document.createElement("span");
        label.textContent = "Copy";
        btn.appendChild(label);

        btn.addEventListener("click", async () => {
            try {
                await navigator.clipboard.writeText(textToCopy);
                label.textContent = "Copied";
                showToast("Response copied to clipboard");
                window.setTimeout(() => {
                    label.textContent = "Copy";
                }, 1600);
            } catch {
                showToast("Unable to access clipboard");
            }
        });

        return btn;
    }

    function appendInlineFormatted(parent, text) {
        const tokenRegex = /(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\((https?:\/\/[^\s)]+)\))/g;
        let lastIndex = 0;
        let match;

        while ((match = tokenRegex.exec(text)) !== null) {
            if (match.index > lastIndex) {
                parent.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
            }

            const token = match[0];
            if (token.startsWith("`") && token.endsWith("`")) {
                const code = document.createElement("code");
                code.className = "md-inline-code";
                code.textContent = token.slice(1, -1);
                parent.appendChild(code);
            } else if (token.startsWith("**") && token.endsWith("**")) {
                const strong = document.createElement("strong");
                strong.textContent = token.slice(2, -2);
                parent.appendChild(strong);
            } else if (token.startsWith("*") && token.endsWith("*")) {
                const em = document.createElement("em");
                em.textContent = token.slice(1, -1);
                parent.appendChild(em);
            } else if (token.startsWith("[") && match[2]) {
                const labelEnd = token.indexOf("]");
                const link = document.createElement("a");
                link.href = match[2];
                link.target = "_blank";
                link.rel = "noopener noreferrer";
                link.textContent = token.slice(1, labelEnd);
                parent.appendChild(link);
            } else {
                parent.appendChild(document.createTextNode(token));
            }

            lastIndex = tokenRegex.lastIndex;
        }

        if (lastIndex < text.length) {
            parent.appendChild(document.createTextNode(text.slice(lastIndex)));
        }
    }

    function splitTableRow(line) {
        let trimmed = line.trim();
        if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
        if (trimmed.endsWith("|")) trimmed = trimmed.slice(0, -1);
        return trimmed.split("|").map((cell) => cell.trim());
    }

    function isTableSeparator(line) {
        const trimmed = line.trim();
        return /^\|?(\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test(trimmed);
    }

    function createCodeBlockElement(lang, codeText) {
        const wrapper = document.createElement("div");
        wrapper.className = "md-code-block";

        const header = document.createElement("div");
        header.className = "md-code-header";

        const langSpan = document.createElement("span");
        langSpan.textContent = lang || "code";

        const copyBtn = document.createElement("button");
        copyBtn.type = "button";
        copyBtn.className = "md-code-copy";
        copyBtn.textContent = "Copy";
        copyBtn.addEventListener("click", async () => {
            try {
                await navigator.clipboard.writeText(codeText);
                copyBtn.textContent = "Copied";
                window.setTimeout(() => {
                    copyBtn.textContent = "Copy";
                }, 1500);
            } catch {
                showToast("Unable to access clipboard");
            }
        });

        header.append(langSpan, copyBtn);

        const pre = document.createElement("pre");
        const code = document.createElement("code");
        code.textContent = codeText;
        pre.appendChild(code);

        wrapper.append(header, pre);
        return wrapper;
    }

    function renderMarkdownSafe(markdownText) {
        const frag = document.createDocumentFragment();
        const lines = String(markdownText || "").replace(/\r\n?/g, "\n").split("\n");
        let i = 0;

        while (i < lines.length) {
            const line = lines[i];
            const trimmed = line.trim();

            if (!trimmed) {
                i += 1;
                continue;
            }

            // Fenced code block
            if (trimmed.startsWith("```")) {
                const lang = trimmed.slice(3).trim();
                const codeLines = [];
                i += 1;
                while (i < lines.length && !lines[i].trim().startsWith("```")) {
                    codeLines.push(lines[i]);
                    i += 1;
                }
                i += 1;
                frag.appendChild(createCodeBlockElement(lang, codeLines.join("\n")));
                continue;
            }

            // Horizontal rule
            if (/^([-*_]){3,}$/.test(trimmed)) {
                frag.appendChild(document.createElement("hr"));
                i += 1;
                continue;
            }

            // Heading (# .. ####)
            const headingMatch = trimmed.match(/^(#{1,4})\s+(.+)$/);
            if (headingMatch) {
                const level = headingMatch[1].length;
                const heading = document.createElement(`h${level}`);
                appendInlineFormatted(heading, headingMatch[2]);
                frag.appendChild(heading);
                i += 1;
                continue;
            }

            // Blockquote
            if (trimmed.startsWith(">")) {
                const quote = document.createElement("blockquote");
                const quoteLines = [];
                while (i < lines.length && lines[i].trim().startsWith(">")) {
                    quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
                    i += 1;
                }
                const p = document.createElement("p");
                appendInlineFormatted(p, quoteLines.join(" "));
                quote.appendChild(p);
                frag.appendChild(quote);
                continue;
            }

            // Table
            if (
                trimmed.includes("|") &&
                i + 1 < lines.length &&
                isTableSeparator(lines[i + 1])
            ) {
                const tableWrap = document.createElement("div");
                tableWrap.className = "md-table-wrap";
                const table = document.createElement("table");
                table.className = "md-table";

                const thead = document.createElement("thead");
                const headRow = document.createElement("tr");
                splitTableRow(trimmed).forEach((cellText) => {
                    const th = document.createElement("th");
                    appendInlineFormatted(th, cellText);
                    headRow.appendChild(th);
                });
                thead.appendChild(headRow);
                table.appendChild(thead);

                const tbody = document.createElement("tbody");
                i += 2;
                while (i < lines.length && lines[i].trim().includes("|")) {
                    const rowLine = lines[i].trim();
                    if (!rowLine) break;
                    const tr = document.createElement("tr");
                    splitTableRow(rowLine).forEach((cellText) => {
                        const td = document.createElement("td");
                        appendInlineFormatted(td, cellText);
                        tr.appendChild(td);
                    });
                    tbody.appendChild(tr);
                    i += 1;
                }
                table.appendChild(tbody);
                tableWrap.appendChild(table);
                frag.appendChild(tableWrap);
                continue;
            }

            // Unordered list
            if (/^[-*+]\s+/.test(trimmed)) {
                const ul = document.createElement("ul");
                while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
                    const li = document.createElement("li");
                    appendInlineFormatted(li, lines[i].trim().replace(/^[-*+]\s+/, ""));
                    ul.appendChild(li);
                    i += 1;
                }
                frag.appendChild(ul);
                continue;
            }

            // Ordered list
            if (/^\d+\.\s+/.test(trimmed)) {
                const ol = document.createElement("ol");
                while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
                    const li = document.createElement("li");
                    appendInlineFormatted(li, lines[i].trim().replace(/^\d+\.\s+/, ""));
                    ol.appendChild(li);
                    i += 1;
                }
                frag.appendChild(ol);
                continue;
            }

            // Paragraph
            const paraLines = [];
            while (i < lines.length) {
                const cur = lines[i].trim();
                if (
                    !cur ||
                    cur.startsWith("```") ||
                    /^#{1,4}\s+/.test(cur) ||
                    /^([-*_]){3,}$/.test(cur) ||
                    cur.startsWith(">") ||
                    /^[-*+]\s+/.test(cur) ||
                    /^\d+\.\s+/.test(cur) ||
                    (cur.includes("|") &&
                        i + 1 < lines.length &&
                        isTableSeparator(lines[i + 1]))
                ) {
                    break;
                }
                paraLines.push(cur);
                i += 1;
            }
            const p = document.createElement("p");
            appendInlineFormatted(p, paraLines.join(" "));
            frag.appendChild(p);
        }

        return frag;
    }

    function renderMessages() {
        const activeChat = state.chats.find((c) => c.id === state.activeChatId);

        if (!activeChat) {
            el.welcomeState.hidden = false;
            el.messagesContainer.hidden = true;
            el.messagesContainer.replaceChildren();
            return;
        }

        el.welcomeState.hidden = true;
        el.messagesContainer.hidden = false;
        el.messagesContainer.replaceChildren();

        const messages = Array.isArray(activeChat.messages) ? activeChat.messages : [];
        messages.forEach((msg) => {
            const row = document.createElement("article");
            row.className = `message-row ${msg.role}`;

            if (msg.role === "user") {
                const bubble = document.createElement("div");
                bubble.className = "user-bubble";

                if (Array.isArray(msg.attachments) && msg.attachments.length > 0) {
                    const attList = document.createElement("div");
                    attList.className = "user-attachments-list";
                    msg.attachments.forEach((att) => {
                        const pill = document.createElement("span");
                        pill.className = "message-attachment-pill";
                        pill.textContent = `${att.name} (${formatFileSize(att.size)})`;
                        attList.appendChild(pill);
                    });
                    bubble.appendChild(attList);
                }

                if (msg.text) {
                    const textNode = document.createElement("div");
                    textNode.textContent = msg.text;
                    bubble.appendChild(textNode);
                }

                row.appendChild(bubble);
            } else {
                const avatar = document.createElement("div");
                avatar.className = "assistant-avatar";
                avatar.setAttribute("aria-hidden", "true");
                avatar.appendChild(createNexoraMiniSvg());

                const content = document.createElement("div");
                content.className = "assistant-content";

                const header = document.createElement("div");
                header.className = "assistant-header";

                const name = document.createElement("span");
                name.className = "assistant-name";
                name.textContent = "Nexora AI";

                const tag = document.createElement("span");
                tag.className = "assistant-model-tag";
                tag.textContent = msg.model || state.selectedModel;

                header.append(name, tag);

                const body = document.createElement("div");
                body.className = "assistant-text";

                if (msg.pending) {
                    const dots = document.createElement("div");
                    dots.className = "typing-dots";
                    dots.setAttribute("aria-label", "Nexora AI is thinking");
                    for (let i = 0; i < 3; i += 1) {
                        dots.appendChild(document.createElement("span"));
                    }
                    body.appendChild(dots);
                } else if (msg.isError) {
                    body.classList.add("is-error");
                    body.textContent = msg.text;
                } else {
                    body.classList.add("md-body");
                    body.appendChild(renderMarkdownSafe(msg.text || ""));
                }

                content.append(header, body);

                if (!msg.pending && !msg.isError && msg.image_url) {
                    content.appendChild(createGeneratedImageCard(msg.image_url));
                }

                if (!msg.pending && !msg.isError && !msg.image_url && msg.text) {
                    const actions = document.createElement("div");
                    actions.className = "message-actions";
                    actions.appendChild(createCopyButton(msg.text));
                    content.appendChild(actions);
                }

                row.append(avatar, content);
            }

            el.messagesContainer.appendChild(row);
        });

        el.chatViewport.scrollTo({
            top: el.chatViewport.scrollHeight,
            behavior: "smooth"
        });
    }

    // =========================================================================
    // Interactions & State Updates
    // =========================================================================

    function updateSendButtonState() {
        const hasText = el.messageInput.value.trim().length > 0;
        const hasAttachments = state.attachments.length > 0;
        el.sendBtn.disabled = state.isResponding || (!hasText && !hasAttachments);
    }

    function autoResizeTextarea() {
        el.messageInput.style.height = "auto";
        const nextHeight = Math.min(el.messageInput.scrollHeight, 180);
        el.messageInput.style.height = `${nextHeight}px`;
    }

    function closeMobileSidebar() {
        el.appShell.classList.remove("sidebar-mobile-open");
    }

    function openSidebar() {
        if (isMobileOrTablet()) {
            el.appShell.classList.add("sidebar-mobile-open");
        } else {
            el.appShell.classList.remove("sidebar-collapsed");
        }
    }

    function collapseSidebar() {
        if (isMobileOrTablet()) {
            closeMobileSidebar();
        } else {
            el.appShell.classList.add("sidebar-collapsed");
        }
    }

    function startNewChat() {
        state.activeChatId = null;
        state.attachments = [];
        el.messageInput.value = "";
        autoResizeTextarea();
        renderAttachments();
        renderHistory();
        renderMessages();
        updateSendButtonState();
        closeMobileSidebar();
        el.messageInput.focus();
    }

    async function selectChat(chatId) {
        state.activeChatId = chatId;
        renderHistory();
        closeMobileSidebar();

        const chat = state.chats.find((c) => c.id === chatId);
        if (!chat) return;

        if (!Array.isArray(chat.messages) && !String(chatId).startsWith("temp-")) {
            renderMessages();
            try {
                const response = await fetch(`/api/chats/${encodeURIComponent(chatId)}`);
                const data = await response.json().catch(() => ({}));
                if (response.status === 401) {
                    handleUnauthorized("Please sign in to continue.");
                    return;
                }
                if (!response.ok || !data.chat) {
                    throw new Error(data.error || "Unable to load conversation.");
                }
                chat.messages = Array.isArray(data.chat.messages)
                    ? data.chat.messages
                    : [];
                if (state.activeChatId === chatId) {
                    renderMessages();
                }
            } catch (error) {
                showToast(error.message || "Unable to load conversation.");
            }
            return;
        }

        renderMessages();
    }

    async function deleteChat(chatId) {
        const isTemp = String(chatId).startsWith("temp-");
        if (!isTemp) {
            try {
                const response = await fetch(`/api/chats/${encodeURIComponent(chatId)}`, {
                    method: "DELETE"
                });
                const data = await response.json().catch(() => ({}));
                if (response.status === 401) {
                    handleUnauthorized("Please sign in to continue.");
                    return;
                }
                if (!response.ok && response.status !== 404) {
                    throw new Error(data.error || "Unable to delete conversation.");
                }
            } catch (error) {
                showToast(error.message || "Unable to delete conversation.");
                return;
            }
        }

        state.chats = state.chats.filter((c) => c.id !== chatId);
        if (state.activeChatId === chatId) {
            state.activeChatId = null;
        }
        renderHistory();
        renderMessages();
        showToast("Conversation removed");
    }

    async function clearAllChats() {
        try {
            const response = await fetch("/api/chats", { method: "DELETE" });
            const data = await response.json().catch(() => ({}));
            if (response.status === 401) {
                handleUnauthorized("Please sign in to continue.");
                return;
            }
            if (!response.ok) {
                throw new Error(data.error || "Unable to clear conversations.");
            }
            state.chats = [];
            state.activeChatId = null;
            renderHistory();
            renderMessages();
            showToast("All conversations cleared");
        } catch (error) {
            showToast(error.message || "Unable to clear conversations.");
        }
    }

    function addFiles(fileList) {
        const incoming = Array.from(fileList || []);
        if (incoming.length === 0) return;

        incoming.forEach((file) => {
            if (state.attachments.length >= 6) return;
            state.attachments.push({
                name: file.name,
                size: file.size,
                type: file.type
            });
        });

        renderAttachments();
        updateSendButtonState();
        showToast(
            incoming.length === 1
                ? `Attached ${incoming[0].name}`
                : `Attached ${incoming.length} files`
        );
    }

    async function handleSendMessage(overridePrompt) {
        if (state.isResponding) return;

        const rawText =
            typeof overridePrompt === "string"
                ? overridePrompt
                : el.messageInput.value;
        const text = rawText.trim();
        const attachedSnapshot = state.attachments.map((a) => ({ ...a }));

        if (!text && attachedSnapshot.length === 0) return;

        let chat = state.chats.find((c) => c.id === state.activeChatId);
        if (!chat) {
            const titleBase = text || attachedSnapshot[0].name;
            const title =
                titleBase.length > 42 ? `${titleBase.slice(0, 42)}...` : titleBase;
            chat = {
                id: `temp-${Date.now()}`,
                title,
                group: "Today",
                model: state.selectedModel,
                messages: []
            };
            state.chats.unshift(chat);
            state.activeChatId = chat.id;
        } else if (!Array.isArray(chat.messages)) {
            chat.messages = [];
        }

        const isTempChat = String(chat.id).startsWith("temp-");
        const activeTempId = chat.id;

        const historyPayload = chat.messages
            .filter(
                (m) =>
                    !m.pending &&
                    !m.isError &&
                    (m.text || (Array.isArray(m.attachments) && m.attachments.length > 0))
            )
            .map((m) => ({
                role: m.role,
                text: m.text || "",
                attachments: Array.isArray(m.attachments) ? m.attachments : []
            }));

        chat.messages.push({
            role: "user",
            text,
            attachments: attachedSnapshot
        });

        const pendingAssistantMessage = {
            role: "assistant",
            model: state.selectedModel,
            text: "",
            pending: true
        };
        chat.messages.push(pendingAssistantMessage);

        if (typeof overridePrompt !== "string") {
            el.messageInput.value = "";
            autoResizeTextarea();
        }
        state.attachments = [];
        state.isResponding = true;

        renderAttachments();
        renderHistory();
        renderMessages();
        updateSendButtonState();

        try {
            const response = await fetch("/api/chat", {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    message: text,
                    chat_id: isTempChat ? null : chat.id,
                    history: isTempChat ? historyPayload : [],
                    model: state.selectedModel,
                    attachments: attachedSnapshot
                })
            });

            let data = null;
            try {
                data = await response.json();
            } catch {
                data = null;
            }

            if (response.status === 401) {
                handleUnauthorized("Your session expired. Please sign in again.");
                return;
            }

            if (!response.ok || !data || !data.reply) {
                const serverError =
                    data && data.error
                        ? data.error
                        : "Unable to get a response from Nexora AI. Please try again.";
                throw new Error(serverError);
            }

            if (data.chat_id && isTempChat) {
                chat.id = data.chat_id;
                chat.title = data.title || chat.title;
                chat.group = data.group || "Today";
                if (state.activeChatId === activeTempId) {
                    state.activeChatId = data.chat_id;
                }
            }

            // Move updated conversation to top of sidebar list
            state.chats = [chat, ...state.chats.filter((c) => c !== chat)];

            pendingAssistantMessage.pending = false;
            pendingAssistantMessage.isError = false;
            pendingAssistantMessage.model = data.model || state.selectedModel;
            pendingAssistantMessage.text = data.reply;
            pendingAssistantMessage.image_url = data.image_url || null;
        } catch (error) {
            const friendlyError =
                error && error.message
                    ? error.message
                    : "Unable to connect to Nexora AI. Please check your server and try again.";
            pendingAssistantMessage.pending = false;
            pendingAssistantMessage.isError = true;
            pendingAssistantMessage.text = friendlyError;
            showToast(friendlyError);
        } finally {
            state.isResponding = false;
            renderHistory();
            renderMessages();
            updateSendButtonState();
            el.messageInput.focus();
        }
    }

    // =========================================================================
    // Popovers & Modals
    // =========================================================================

    function closeAllDropdowns() {
        el.modelDropdown.hidden = true;
        el.modelSelectorBtn.setAttribute("aria-expanded", "false");
        el.profilePopover.hidden = true;
        el.userProfileBtn.setAttribute("aria-expanded", "false");
    }

    function openSettingsModal() {
        closeAllDropdowns();
        el.displayNameInput.value = state.user?.name || state.settings.displayName;
        el.workspaceLabelInput.value = state.settings.workspaceLabel;
        el.enterToSendToggle.checked = state.settings.enterToSend;
        el.compactModeToggle.checked = state.settings.compactMode;
        el.settingsDialog.showModal();
    }

    function bindEvents() {
        el.sidebarCollapseBtn.addEventListener("click", collapseSidebar);
        el.sidebarOpenBtn.addEventListener("click", openSidebar);
        el.sidebarBackdrop.addEventListener("click", closeMobileSidebar);

        el.brandHome.addEventListener("click", (event) => {
            event.preventDefault();
            startNewChat();
        });
        el.newChatBtn.addEventListener("click", startNewChat);
        el.mobileNewChatBtn.addEventListener("click", startNewChat);

        el.historySearchInput.addEventListener("input", (event) => {
            state.searchQuery = event.target.value;
            renderHistory();
        });

        // Model selector dropdown
        el.modelSelectorBtn.addEventListener("click", (event) => {
            event.stopPropagation();
            const isOpen = !el.modelDropdown.hidden;
            closeAllDropdowns();
            el.modelDropdown.hidden = isOpen;
            el.modelSelectorBtn.setAttribute("aria-expanded", String(!isOpen));
        });

        el.modelDropdown.querySelectorAll(".model-option").forEach((option) => {
            option.addEventListener("click", () => {
                state.selectedModel = option.dataset.model;
                saveState();
                applyProfileAndSettings();
                closeAllDropdowns();
                showToast(`Switched mode to ${state.selectedModel}`);
            });
        });

        // User profile popover
        el.userProfileBtn.addEventListener("click", (event) => {
            event.stopPropagation();
            const isOpen = !el.profilePopover.hidden;
            closeAllDropdowns();
            el.profilePopover.hidden = isOpen;
            el.userProfileBtn.setAttribute("aria-expanded", String(!isOpen));
        });

        el.settingsBtn.addEventListener("click", openSettingsModal);
        el.popoverEditProfile.addEventListener("click", openSettingsModal);

        el.popoverShortcuts.addEventListener("click", () => {
            closeAllDropdowns();
            el.shortcutsDialog.showModal();
        });

        el.popoverClearChats.addEventListener("click", () => {
            closeAllDropdowns();
            clearAllChats();
        });

        el.popoverLogoutBtn.addEventListener("click", handleLogout);

        // Auth events
        el.authTabLogin.addEventListener("click", () => setAuthMode("login"));
        el.authTabRegister.addEventListener("click", () => setAuthMode("register"));
        el.authForm.addEventListener("submit", handleAuthSubmit);
        el.authTogglePassword.addEventListener("click", () => {
            const isPassword = el.authPasswordInput.type === "password";
            el.authPasswordInput.type = isPassword ? "text" : "password";
            el.authTogglePassword.setAttribute(
                "aria-label",
                isPassword ? "Hide password" : "Show password"
            );
        });

        // Settings dialog
        el.closeSettingsBtn.addEventListener("click", () => el.settingsDialog.close());
        el.cancelSettingsBtn.addEventListener("click", () => el.settingsDialog.close());
        el.saveSettingsBtn.addEventListener("click", async () => {
            const newName =
                el.displayNameInput.value.trim() ||
                state.user?.name ||
                DEFAULT_SETTINGS.displayName;

            if (state.user && newName !== state.user.name) {
                try {
                    const response = await fetch("/api/auth/profile", {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({ name: newName })
                    });
                    const data = await response.json().catch(() => ({}));
                    if (response.ok && data.user) {
                        state.user = data.user;
                    } else if (data.error) {
                        showToast(data.error);
                    }
                } catch {
                    showToast("Unable to update profile name on server.");
                }
            }

            state.settings.displayName = newName;
            state.settings.workspaceLabel =
                el.workspaceLabelInput.value.trim() || DEFAULT_SETTINGS.workspaceLabel;
            state.settings.enterToSend = el.enterToSendToggle.checked;
            state.settings.compactMode = el.compactModeToggle.checked;
            saveState();
            applyProfileAndSettings();
            el.settingsDialog.close();
            showToast("Settings saved");
        });

        el.clearAllHistoryBtn.addEventListener("click", () => {
            clearAllChats();
        });

        el.closeShortcutsBtn.addEventListener("click", () => el.shortcutsDialog.close());

        // Composer input & submission
        el.messageInput.addEventListener("input", () => {
            autoResizeTextarea();
            updateSendButtonState();
        });

        el.messageInput.addEventListener("keydown", (event) => {
            if (
                event.key === "Enter" &&
                !event.shiftKey &&
                state.settings.enterToSend
            ) {
                event.preventDefault();
                if (!el.sendBtn.disabled) {
                    handleSendMessage();
                }
            }
        });

        el.composerForm.addEventListener("submit", (event) => {
            event.preventDefault();
            handleSendMessage();
        });

        // Attachments (click & drag-and-drop)
        el.attachBtn.addEventListener("click", () => {
            el.fileInput.click();
        });

        el.fileInput.addEventListener("change", (event) => {
            addFiles(event.target.files);
            el.fileInput.value = "";
        });

        el.composerForm.addEventListener("dragover", (event) => {
            event.preventDefault();
            el.composerForm.classList.add("is-dragover");
        });

        el.composerForm.addEventListener("dragleave", () => {
            el.composerForm.classList.remove("is-dragover");
        });

        el.composerForm.addEventListener("drop", (event) => {
            event.preventDefault();
            el.composerForm.classList.remove("is-dragover");
            if (event.dataTransfer && event.dataTransfer.files) {
                addFiles(event.dataTransfer.files);
            }
        });

        // Global shortcuts & click-outside
        document.addEventListener("click", (event) => {
            if (!event.target.closest(".model-selector-wrap")) {
                el.modelDropdown.hidden = true;
                el.modelSelectorBtn.setAttribute("aria-expanded", "false");
            }
            if (!event.target.closest(".profile-menu-wrap")) {
                el.profilePopover.hidden = true;
                el.userProfileBtn.setAttribute("aria-expanded", "false");
            }
        });

        document.addEventListener("keydown", (event) => {
            if (!state.user) return;

            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
                event.preventDefault();
                startNewChat();
                return;
            }

            if (event.key === "Escape") {
                closeAllDropdowns();
                closeMobileSidebar();
                return;
            }

            if (
                event.key === "/" &&
                document.activeElement !== el.messageInput &&
                document.activeElement !== el.historySearchInput &&
                !el.settingsDialog.open &&
                !el.shortcutsDialog.open &&
                document.activeElement?.tagName !== "INPUT"
            ) {
                event.preventDefault();
                el.messageInput.focus();
            }
        });

        // Close dialog on backdrop click
        [el.settingsDialog, el.shortcutsDialog].forEach((dialog) => {
            dialog.addEventListener("click", (event) => {
                if (event.target === dialog) {
                    dialog.close();
                }
            });
        });
    }

    async function init() {
        loadState();
        state.user = loadBootstrapUser();
        setAuthMode("login");
        syncAuthUI();
        renderHistory();
        renderAttachments();
        renderMessages();
        updateSendButtonState();
        bindEvents();
        if (state.user) {
            await fetchChats();
        }
    }

    init();
})();
