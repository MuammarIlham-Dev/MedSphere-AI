import { supabase } from './supabase';
import { ApiError } from './api';
import { logger } from './logger';

export type AiTaskType =
  | 'symptom_check'
  | 'summarize_timeline'
  | 'forecast_demand'
  | 'research_insights'
  | 'draft_soap_note'
  | 'extract_report_summary';

export interface SymptomPayload {
  symptoms: string;
  duration: string;
  severity: string;
  history?: string;
}

export interface AiSymptomResponse {
  guidance: string;
  confidence: 'High' | 'Medium' | 'Low';
  disclaimer: boolean;
}

export interface AiTimelineResponse {
  summary: string;
}

export interface AiForecastResponse {
  forecast: string;
  confidence: 'High' | 'Medium' | 'Low';
}

export interface SoapNotePayload {
  bulletNotes: string;
  vitals?: Record<string, string | number> | string;
  diagnosisHint?: string;
}

export interface AiSoapNoteResponse {
  subjective: string;
  objective: string;
  assessment: string;
  care_plan: string;
  disclaimer?: boolean;
}

export interface ReportSummaryPayload {
  documentTitle: string;
  rawText: string;
}

export interface ReportBiomarkerItem {
  name: string;
  value: string;
  reference_range?: string;
  status?: 'normal' | 'high' | 'low' | 'abnormal' | 'info';
}

export interface AiReportSummaryResponse {
  summary: string;
  biomarkers?: ReportBiomarkerItem[];
  takeaways?: string[];
  disclaimer: string;
}

export const aiService = {
  async invokeTask<T>(task: AiTaskType, payload: unknown): Promise<T> {
    const response = (await supabase.functions.invoke('ai-assistant', {
      body: { task, payload }
    })) as { data: unknown; error: unknown };
    
    const rawData = response.data;
    const error = response.error;
    
    if (error) {
      logger.error('AI Edge Function Error', error);
      throw new ApiError('AI_INVOCATION_FAILED', 'Failed to get a response from the AI assistant.');
    }
    
    const data = rawData as Record<string, unknown> | null;
    if (data && typeof data.error === 'string') {
      throw new ApiError('AI_INTERNAL_ERROR', data.error);
    }
    
    return data as T;
  },

  async checkSymptoms(payload: SymptomPayload): Promise<AiSymptomResponse> {
    return this.invokeTask<AiSymptomResponse>('symptom_check', payload);
  },

  async summarizeTimeline(records: unknown[]): Promise<AiTimelineResponse> {
    return this.invokeTask<AiTimelineResponse>('summarize_timeline', { records });
  },

  async forecastDemand(history: unknown[]): Promise<AiForecastResponse> {
    return this.invokeTask<AiForecastResponse>('forecast_demand', { history });
  },

  async draftSoapNote(payload: SoapNotePayload): Promise<AiSoapNoteResponse> {
    return this.invokeTask<AiSoapNoteResponse>('draft_soap_note', payload);
  },

  async extractReportSummary(payload: ReportSummaryPayload): Promise<AiReportSummaryResponse> {
    return this.invokeTask<AiReportSummaryResponse>('extract_report_summary', payload);
  },
};
