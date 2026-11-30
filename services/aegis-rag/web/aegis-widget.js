/**
 * AegisRAG Drop-In Website Widget (Mode 1: Shadow DOM Web Component)
 * Usage on any website:
 *   <script src="https://your-aegis-server/widget/aegis-widget.js"></script>
 *   <aegis-rag-widget endpoint="http://localhost:8080" dataset-id="docs" title="Verified Docs Agent"></aegis-rag-widget>
 */
(function () {
  if (customElements.get('aegis-rag-widget')) return;

  class AegisRagWidget extends HTMLElement {
    constructor() {
      super();
      this.attachShadow({ mode: 'open' });
      this.isOpen = false;
      this.messages = [];
    }

    connectedCallback() {
      this.endpoint = (this.getAttribute('endpoint') || 'http://localhost:8080').replace(/\/+$/, '');
      this.datasetId = this.getAttribute('dataset-id') || 'default';
      this.apiKey = this.getAttribute('api-key') || '';
      this.widgetTitle = this.getAttribute('title') || 'AegisRAG Verified Agent';
      this.strictness = this.getAttribute('strictness') || 'zero_tolerance';
      this.render();
    }

    render() {
      this.shadowRoot.innerHTML = `
        <style>
          :host {
            --bg: #0f1117;
            --surface: #181c25;
            --border: #2a3142;
            --text: #eef1f7;
            --muted: #94a0b8;
            --accent: #3b82f6;
            --ok: #10b981;
            --warn: #f59e0b;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
            position: fixed;
            bottom: 22px;
            right: 22px;
            z-index: 2147483640;
          }
          .fab {
            width: 56px;
            height: 56px;
            border-radius: 50%;
            border: 1px solid var(--border);
            background: var(--accent);
            color: #fff;
            font-size: 22px;
            cursor: pointer;
            box-shadow: 0 10px 28px rgba(0, 0, 0, 0.35);
            display: flex;
            align-items: center;
            justify-content: center;
          }
          .panel {
            display: none;
            flex-direction: column;
            width: 380px;
            max-width: calc(100vw - 32px);
            height: 520px;
            max-height: calc(100vh - 100px);
            background: var(--bg);
            color: var(--text);
            border: 1px solid var(--border);
            border-radius: 16px;
            box-shadow: 0 18px 48px rgba(0, 0, 0, 0.45);
            overflow: hidden;
            margin-bottom: 12px;
          }
          .panel.open { display: flex; }
          .header {
            padding: 14px 16px;
            background: var(--surface);
            border-bottom: 1px solid var(--border);
            display: flex;
            justify-content: space-between;
            align-items: center;
          }
          .title { font-size: 14px; font-weight: 600; }
          .badge {
            font-size: 10px;
            padding: 2px 8px;
            border-radius: 999px;
            background: rgba(16, 185, 129, 0.16);
            color: var(--ok);
            border: 1px solid rgba(16, 185, 129, 0.35);
          }
          .feed {
            flex: 1;
            overflow-y: auto;
            padding: 14px;
            display: flex;
            flex-direction: column;
            gap: 10px;
          }
          .msg {
            padding: 10px 12px;
            border-radius: 12px;
            font-size: 13px;
            line-height: 1.45;
            max-width: 90%;
          }
          .msg.user {
            align-self: flex-end;
            background: var(--accent);
            color: #fff;
          }
          .msg.bot {
            align-self: flex-start;
            background: var(--surface);
            border: 1px solid var(--border);
          }
          .msg.abstained {
            border-color: rgba(245, 158, 11, 0.55);
          }
          .status-tag {
            display: inline-block;
            font-size: 10px;
            font-weight: 600;
            margin-bottom: 6px;
            letter-spacing: 0.04em;
          }
          .status-tag.ok { color: var(--ok); }
          .status-tag.warn { color: var(--warn); }
          .citations {
            margin-top: 8px;
            padding-top: 8px;
            border-top: 1px solid var(--border);
            display: flex;
            flex-direction: column;
            gap: 6px;
          }
          .cite {
            font-size: 11px;
            color: var(--muted);
            background: rgba(255, 255, 255, 0.03);
            padding: 6px 8px;
            border-radius: 8px;
            border: 1px solid var(--border);
          }
          .cite b { color: var(--text); }
          .composer {
            display: flex;
            gap: 8px;
            padding: 10px;
            background: var(--surface);
            border-top: 1px solid var(--border);
          }
          input {
            flex: 1;
            background: var(--bg);
            color: var(--text);
            border: 1px solid var(--border);
            border-radius: 10px;
            padding: 9px 12px;
            font-size: 13px;
            outline: none;
          }
          .send {
            background: var(--accent);
            color: #fff;
            border: none;
            border-radius: 10px;
            padding: 0 14px;
            font-size: 13px;
            font-weight: 600;
            cursor: pointer;
          }
          .send:disabled { opacity: 0.5; cursor: not-allowed; }
        </style>
        <div class="panel" id="panel">
          <div class="header">
            <span class="title">${this.escapeHtml(this.widgetTitle)}</span>
            <span class="badge">ZERO-HALLUCINATION</span>
          </div>
          <div class="feed" id="feed">
            <div class="msg bot">
              Ask a question scoped strictly to dataset <b>${this.escapeHtml(this.datasetId)}</b>. Every claim is verified against source spans.
            </div>
          </div>
          <form class="composer" id="form">
            <input id="input" type="text" placeholder="Ask about the dataset..." autocomplete="off" />
            <button class="send" id="send" type="submit">Send</button>
          </form>
        </div>
        <button class="fab" id="fab" aria-label="Toggle verified RAG assistant">✦</button>
      `;

      const panel = this.shadowRoot.getElementById('panel');
      const fab = this.shadowRoot.getElementById('fab');
      const form = this.shadowRoot.getElementById('form');

      fab.addEventListener('click', () => {
        this.isOpen = !this.isOpen;
        panel.classList.toggle('open', this.isOpen);
      });

      form.addEventListener('submit', (e) => {
        e.preventDefault();
        this.handleSubmit();
      });
    }

    escapeHtml(str) {
      return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
    }

    async handleSubmit() {
      const input = this.shadowRoot.getElementById('input');
      const send = this.shadowRoot.getElementById('send');
      const feed = this.shadowRoot.getElementById('feed');
      const q = input.value.trim();
      if (!q) return;

      input.value = '';
      send.disabled = true;

      const userEl = document.createElement('div');
      userEl.className = 'msg user';
      userEl.textContent = q;
      feed.appendChild(userEl);
      feed.scrollTop = feed.scrollHeight;

      const botEl = document.createElement('div');
      botEl.className = 'msg bot';
      botEl.textContent = 'Retrieving and verifying claims...';
      feed.appendChild(botEl);
      feed.scrollTop = feed.scrollHeight;

      try {
        const headers = { 'Content-Type': 'application/json' };
        if (this.apiKey) headers['x-aegis-key'] = this.apiKey;

        const resp = await fetch(`${this.endpoint}/v1/agent/query`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            dataset_id: this.datasetId,
            query: q,
            strictness: this.strictness,
          }),
        });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const data = await resp.json();

        const isAbstained = data.status !== 'ANSWERED';
        if (isAbstained) botEl.classList.add('abstained');

        let html = `<div class="status-tag ${isAbstained ? 'warn' : 'ok'}">${
          isAbstained ? 'ABSTAINED (NO VERIFIED EVIDENCE)' : 'VERIFIED AGAINST DATASET'
        }</div><div>${this.escapeHtml(data.answer)}</div>`;

        if (Array.isArray(data.citations) && data.citations.length > 0) {
          html += '<div class="citations">';
          for (const c of data.citations) {
            html += `<div class="cite"><b>${this.escapeHtml(c.source_id)}</b> (bytes ${c.start_byte}–${c.end_byte}): “${this.escapeHtml(c.verbatim_quote)}”</div>`;
          }
          html += '</div>';
        }
        botEl.innerHTML = html;
      } catch (err) {
        botEl.classList.add('abstained');
        botEl.textContent = `Endpoint error: ${err.message}`;
      } finally {
        send.disabled = false;
        feed.scrollTop = feed.scrollHeight;
      }
    }
  }

  customElements.define('aegis-rag-widget', AegisRagWidget);
})();
