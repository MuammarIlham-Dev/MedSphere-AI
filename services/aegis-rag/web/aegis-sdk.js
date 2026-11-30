/**
 * AegisRAG Lightweight JavaScript SDK (Mode 2: Standalone Agent API Client)
 * Zero dependencies. Works in browsers, Next.js, React, Vue, and Node 18+.
 */
export class AegisClient {
  constructor({ endpoint, apiKey = null, datasetId = 'default', provider = null } = {}) {
    if (!endpoint) throw new Error('AegisClient requires an endpoint URL');
    this.endpoint = endpoint.replace(/\/+$/, '');
    this.apiKey = apiKey;
    this.datasetId = datasetId;
    this.provider = provider;
  }

  _headers() {
    const h = { 'Content-Type': 'application/json' };
    if (this.apiKey) h['x-aegis-key'] = this.apiKey;
    return h;
  }

  async health() {
    const res = await fetch(`${this.endpoint}/v1/health`);
    if (!res.ok) throw new Error(`Health check failed (${res.status})`);
    return res.json();
  }

  async ingest({ sourceId, content, datasetId = this.datasetId, mode = 'auto', maxBytes, overlapBytes }) {
    const res = await fetch(`${this.endpoint}/v1/datasets/${encodeURIComponent(datasetId)}/ingest`, {
      method: 'POST',
      headers: this._headers(),
      body: JSON.stringify({
        source_id: sourceId,
        content,
        mode,
        max_bytes: maxBytes,
        overlap_bytes: overlapBytes,
        provider: this.provider,
      }),
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  }

  async ingestPdf({ sourceId, pdfBase64 = null, filePath = null, datasetId = this.datasetId, maxBytes, overlapBytes }) {
    const res = await fetch(`${this.endpoint}/v1/datasets/${encodeURIComponent(datasetId)}/ingest/pdf`, {
      method: 'POST',
      headers: this._headers(),
      body: JSON.stringify({
        source_id: sourceId,
        pdf_base64: pdfBase64,
        file_path: filePath,
        max_bytes: maxBytes,
        overlap_bytes: overlapBytes,
        provider: this.provider,
      }),
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  }

  async ingestSqlite({ dbPath, tables = null, maxRowsPerTable = 50000, datasetId = this.datasetId, maxBytes }) {
    const res = await fetch(`${this.endpoint}/v1/datasets/${encodeURIComponent(datasetId)}/ingest/sqlite`, {
      method: 'POST',
      headers: this._headers(),
      body: JSON.stringify({
        db_path: dbPath,
        tables,
        max_rows_per_table: maxRowsPerTable,
        max_bytes: maxBytes,
        provider: this.provider,
      }),
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  }

  async query(question, {
    datasetId = this.datasetId,
    topK = 5,
    minDenseScore = 0.55,
    minSparseScore = 1.2,
    strictness = 'zero_tolerance',
    responseFormat = 'markdown',
    reportTitle = null,
    agentPersona = null,
  } = {}) {
    const res = await fetch(`${this.endpoint}/v1/agent/query`, {
      method: 'POST',
      headers: this._headers(),
      body: JSON.stringify({
        dataset_id: datasetId,
        query: question,
        top_k: topK,
        min_dense_score: minDenseScore,
        min_sparse_score: minSparseScore,
        strictness,
        response_format: responseFormat,
        report_title: reportTitle,
        agent_persona: agentPersona,
        provider: this.provider,
      }),
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  }

  /**
   * Export any VerifiedAnswer to 'pdf' | 'latexpdf' | 'docx' | 'xlsx' | 'latex' | 'markdown' | 'csv'.
   * Returns a Blob ready for download or upload.
   */
  async exportReport(verifiedAnswer, { format = 'pdf', title = 'AegisRAG Verified Report' } = {}) {
    const res = await fetch(`${this.endpoint}/v1/agent/export`, {
      method: 'POST',
      headers: this._headers(),
      body: JSON.stringify({
        verified_answer: verifiedAnswer,
        format,
        title,
      }),
    });
    if (!res.ok) throw new Error(await res.text());
    return res.blob();
  }

  /**
   * Stream large PDF files via multipart/form-data (supports >64MB uploads without base64 bloat).
   */
  async uploadPdfMultipart(file, { datasetId = this.datasetId, sourceId = null, maxBytes, overlapBytes } = {}) {
    const fd = new FormData();
    fd.append('file', file);
    if (sourceId) fd.append('source_id', sourceId);
    if (maxBytes != null) fd.append('max_bytes', String(maxBytes));
    if (overlapBytes != null) fd.append('overlap_bytes', String(overlapBytes));
    const headers = {};
    if (this.apiKey) headers['x-aegis-key'] = this.apiKey;
    const res = await fetch(`${this.endpoint}/v1/datasets/${encodeURIComponent(datasetId)}/ingest/pdf/upload`, {
      method: 'POST',
      headers,
      body: fd,
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  }

  /* =================== MEDICAL PHASE 1 METHODS =================== */

  async startMedicalSession({ initialMessage = null, intakePatch = null } = {}) {
    const res = await fetch(`${this.endpoint}/v1/medical/sessions`, {
      method: 'POST',
      headers: this._headers(),
      body: JSON.stringify({
        initial_message: initialMessage,
        intake_patch: intakePatch,
      }),
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  }

  async getMedicalSession(sessionId) {
    const res = await fetch(`${this.endpoint}/v1/medical/sessions/${encodeURIComponent(sessionId)}`, {
      method: 'GET',
      headers: this._headers(),
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  }

  async sendMedicalTurn(sessionId, {
    message = '',
    intakePatch = null,
    datasetId = null,
    topK = 5,
    minDenseScore = 0.35,
    minSparseScore = 0.8,
    strictness = 'drop_ungrounded',
    telehealthOnly = null,
  } = {}) {
    const res = await fetch(`${this.endpoint}/v1/medical/sessions/${encodeURIComponent(sessionId)}/turn`, {
      method: 'POST',
      headers: this._headers(),
      body: JSON.stringify({
        message,
        intake_patch: intakePatch,
        dataset_id: datasetId,
        top_k: topK,
        min_dense_score: minDenseScore,
        min_sparse_score: minSparseScore,
        strictness,
        telehealth_only: telehealthOnly,
        provider: this.provider,
      }),
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  }

  async extractMedicalReport(file, { sessionId = null } = {}) {
    const fd = new FormData();
    fd.append('file', file);
    if (sessionId) fd.append('session_id', sessionId);
    const headers = {};
    if (this.apiKey) headers['x-aegis-key'] = this.apiKey;
    const res = await fetch(`${this.endpoint}/v1/medical/reports/extract`, {
      method: 'POST',
      headers,
      body: fd,
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  }

  async listDoctors({ specialty = null, telehealthOnly = false, limit = 6 } = {}) {
    const qs = new URLSearchParams();
    if (specialty) qs.set('specialty', specialty);
    if (telehealthOnly) qs.set('telehealth_only', 'true');
    qs.set('limit', String(limit));
    const res = await fetch(`${this.endpoint}/v1/medical/doctors?${qs.toString()}`, {
      method: 'GET',
      headers: this._headers(),
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  }

  async bookAppointment({ slotId, sessionId, patientName = null, patientContact = null, preVisitNote = null }) {
    const res = await fetch(`${this.endpoint}/v1/medical/appointments/book`, {
      method: 'POST',
      headers: this._headers(),
      body: JSON.stringify({
        slot_id: slotId,
        session_id: sessionId,
        patient_name: patientName,
        patient_contact: patientContact,
        pre_visit_note: preVisitNote,
      }),
    });
    if (!res.ok) throw new Error(await res.text());
    return res.json();
  }
}
