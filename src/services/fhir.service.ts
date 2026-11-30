import { supabase } from '@/lib/supabase';
import { FhirObservation } from '@/types/fhir.types';
import { ApiError } from '@/lib/api';
import { logger } from '@/lib/logger';

export interface IngestObservationInput {
  patientId: string;
  code?: string;
  display?: string;
  value: number;
  unit?: string;
}

export const fhirService = {
  /**
   * Pushes a FHIR resource to the fhir-gateway edge function.
   */
  async pushResource(resource: Record<string, unknown> | FhirObservation): Promise<{ success: boolean; message: string }> {
    const res = await supabase.functions.invoke<{ success: boolean; message: string; error?: string }>('fhir-gateway', {
      body: resource as Record<string, unknown>,
    });

    if (res.error) {
      logger.error('FHIR Gateway Error', res.error);
      throw new ApiError('FHIR_SYNC_FAILED', 'Failed to sync data with the FHIR Gateway.');
    }

    if (res.data?.error) {
      throw new ApiError('FHIR_VALIDATION_ERROR', res.data.error);
    }

    if (!res.data) {
      throw new ApiError('FHIR_SYNC_FAILED', 'No data returned');
    }

    return res.data;
  },

  /**
   * Sends a structured FHIR Observation (heart rate, SpO2, temperature, etc.) through the FHIR gateway.
   */
  async ingestObservation(input: IngestObservationInput): Promise<{ success: boolean; message: string }> {
    const code = input.code?.trim() || '8867-4';
    const display = input.display?.trim() || 'Heart rate';
    const unit = input.unit?.trim() || 'beats/minute';
    const observation: FhirObservation = {
      resourceType: 'Observation',
      status: 'final',
      category: [{
        coding: [{
          system: 'http://terminology.hl7.org/CodeSystem/observation-category',
          code: 'vital-signs',
          display: 'Vital Signs',
        }],
      }],
      code: {
        coding: [{
          system: 'http://loinc.org',
          code,
          display,
        }],
        text: display,
      },
      subject: {
        reference: `Patient/${input.patientId}`,
      },
      effectiveDateTime: new Date().toISOString(),
      valueQuantity: {
        value: input.value,
        unit,
        system: 'http://unitsofmeasure.org',
      },
    };

    return this.pushResource(observation);
  },

  /**
   * Requests a FHIR R4 Bundle ($everything) export via the fhir-gateway edge function.
   */
  async exportBundle(): Promise<Record<string, unknown>> {
    const res = await supabase.functions.invoke<Record<string, unknown>>('fhir-gateway', {
      body: { action: 'export_bundle' },
    });

    if (res.error) {
      logger.error('FHIR Bundle Export Error', res.error);
      throw new ApiError('FHIR_EXPORT_FAILED', 'Failed to export FHIR Bundle from the FHIR Gateway.');
    }

    if (res.data && typeof res.data.error === 'string') {
      throw new ApiError('FHIR_VALIDATION_ERROR', res.data.error);
    }

    if (!res.data) {
      throw new ApiError('FHIR_EXPORT_FAILED', 'No FHIR bundle data returned');
    }

    return res.data;
  },

  /**
   * Helper method to simulate a wearable device pushing heart rate data.
   */
  async syncWearableHeartRate(bpm: number, patientId: string) {
    const observation: FhirObservation = {
      resourceType: 'Observation',
      status: 'final',
      category: [{
        coding: [{
          system: 'http://terminology.hl7.org/CodeSystem/observation-category',
          code: 'vital-signs',
          display: 'Vital Signs',
        }],
      }],
      code: {
        coding: [{
          system: 'http://loinc.org',
          code: '8867-4',
          display: 'Heart rate',
        }],
        text: 'Heart rate',
      },
      subject: {
        reference: `Patient/${patientId}`,
      },
      effectiveDateTime: new Date().toISOString(),
      valueQuantity: {
        value: bpm,
        unit: 'beats/minute',
        system: 'http://unitsofmeasure.org',
        code: '/min',
      },
    };

    return this.pushResource(observation);
  },
};
