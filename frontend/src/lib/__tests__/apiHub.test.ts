import { describe, expect, it } from 'vitest';
import {
  PUBLIC_API_CATALOG,
  SIMULATION_APP_1_DRAFT_TEMPLATE,
  extractJsonPathValue,
  generatePkceChallenge,
  parseOpenApiDocument,
  sanitizeHeadersForDisplay,
  validateApiBaseUrl,
} from '../apiHub';

describe('apiHub security & OpenAPI utilities', () => {
  it('validates HTTPS URLs and blocks loopback/private/metadata SSRF targets', () => {
    expect(validateApiBaseUrl('https://www.githubstatus.com/')).toEqual({
      valid: true,
      normalized: 'https://www.githubstatus.com',
      unencrypted: false,
    });
    expect(validateApiBaseUrl('http://api.example.com').valid).toBe(false);
    expect(validateApiBaseUrl('https://localhost:8787').valid).toBe(false);
    expect(validateApiBaseUrl('https://127.0.0.1').valid).toBe(false);
    expect(validateApiBaseUrl('https://169.254.169.254').valid).toBe(false);
    expect(validateApiBaseUrl('https://192.168.1.50').valid).toBe(false);
    expect(validateApiBaseUrl('https://10.0.0.1').valid).toBe(false);
    expect(validateApiBaseUrl('https://user:pass@api.example.com').valid).toBe(false);
  });

  it('parses OpenAPI 3.0 specs and rejects invalid or private-server specs', () => {
    const validSpec = JSON.stringify({
      openapi: '3.0.3',
      info: { title: 'Sample API', version: '1.0.0' },
      servers: [{ url: 'https://api.example.com' }],
      paths: {
        '/status': { get: { operationId: 'getStatus', summary: 'Get status' } },
        '/deploy': { post: { operationId: 'triggerDeploy', summary: 'Trigger deploy' } },
      },
    });
    const parsed = parseOpenApiDocument(validSpec);
    expect(parsed.title).toBe('Sample API');
    expect(parsed.operations).toHaveLength(2);
    expect(parsed.operations[0].isWrite).toBe(false);
    expect(parsed.operations[1].isWrite).toBe(true);

    const ssrfSpec = JSON.stringify({
      openapi: '3.0.3',
      info: { title: 'Bad API', version: '1.0.0' },
      servers: [{ url: 'https://127.0.0.1' }],
      paths: { '/status': { get: { summary: 'Get' } } },
    });
    expect(() => parseOpenApiDocument(ssrfSpec)).toThrow(/Invalid OpenAPI server URL/);
  });

  it('redacts sensitive headers and extracts dot-path values safely', () => {
    const cleaned = sanitizeHeadersForDisplay({
      Authorization: 'Bearer abc',
      'X-API-Key': 'xyz',
      'Content-Type': 'application/json',
    });
    expect(cleaned.Authorization).toBe('[REDACTED]');
    expect(cleaned['X-API-Key']).toBe('[REDACTED]');
    expect(cleaned['Content-Type']).toBe('application/json');

    expect(extractJsonPathValue({ status: { indicator: 'none' } }, 'status.indicator')).toBe('none');
    expect(extractJsonPathValue({ status: {} }, 'status.missing')).toBeUndefined();
  });

  it('allows machine-local HTTP only when explicitly bound to a Host Agent', () => {
    expect(validateApiBaseUrl('http://localhost:8080').valid).toBe(false);
    const bound = validateApiBaseUrl('http://localhost:8080', { allowBoundHostAgentLocal: true });
    expect(bound.valid).toBe(true);
    expect(bound.unencrypted).toBe(true);
    expect(
      validateApiBaseUrl('http://169.254.169.254', { allowBoundHostAgentLocal: true }).valid
    ).toBe(false);
  });

  it('defines Simulation Application 1 as an unverified draft template with simulated mock-db label', () => {
    expect(SIMULATION_APP_1_DRAFT_TEMPLATE.status).toBe('draft');
    expect(SIMULATION_APP_1_DRAFT_TEMPLATE.executionMode).toBe('host_agent');
    expect(SIMULATION_APP_1_DRAFT_TEMPLATE.endpoints.every((e) => e.verified === false)).toBe(true);
    const mockDb = SIMULATION_APP_1_DRAFT_TEMPLATE.endpoints.find((e) => e.endpointId === 'mock-db-health');
    expect(mockDb?.simulated).toBe(true);
  });

  it('generates valid S256 PKCE challenges and verified catalog entries', async () => {
    const challenge = await generatePkceChallenge('test-verifier-123');
    expect(challenge.length).toBeGreaterThan(20);
    expect(challenge).not.toContain('=');
    expect(PUBLIC_API_CATALOG.length).toBeGreaterThanOrEqual(4);
  });
});
