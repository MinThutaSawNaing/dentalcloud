import { beforeEach, describe, expect, it, vi } from 'vitest';

const supabaseMock = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn() }));
vi.mock('./supabase', () => ({
  supabase: supabaseMock,
  supabaseUrl: '',
  supabaseAnonKey: ''
}));

import { api } from './api';

describe('authenticated storage settings', () => {
  beforeEach(() => {
    supabaseMock.rpc.mockReset();
    supabaseMock.from.mockReset();
  });

  it('reads storage credentials through the authenticated RPC', async () => {
    supabaseMock.rpc.mockResolvedValue({
      data: {
        storage_url: 'https://storage.example.test',
        storage_anon_key: 'anon-key',
        storage_service_key: 'service-key',
        storage_bucket: 'patient-files'
      },
      error: null
    });

    await expect(api.appSettings.getSupabaseStorage()).resolves.toMatchObject({
      storageUrl: 'https://storage.example.test',
      anonKey: 'anon-key',
      serviceKey: 'service-key',
      bucket: 'patient-files'
    });
    expect(supabaseMock.rpc).toHaveBeenCalledExactlyOnceWith('get_app_storage_credentials');
  });

  it('saves storage settings through the settings-authorized RPC', async () => {
    supabaseMock.rpc.mockResolvedValue({ data: null, error: null });
    await api.appSettings.saveSupabaseStorage({
      storageUrl: 'https://storage.example.test', anonKey: 'anon-key',
      serviceKey: 'service-key', bucket: 'patient-files'
    });

    expect(supabaseMock.rpc).toHaveBeenCalledExactlyOnceWith('save_app_storage_settings', {
      p_settings: {
        id: 1,
        storage_url: 'https://storage.example.test',
        storage_anon_key: 'anon-key',
        storage_service_key: 'service-key',
        storage_bucket: 'patient-files',
        updated_at: expect.any(String)
      }
    });
    expect(supabaseMock.from).not.toHaveBeenCalled();
  });

  it('accepts an empty settings update without inventing credential fields', async () => {
    supabaseMock.rpc.mockResolvedValue({ data: null, error: null });
    await api.appSettings.saveS3Settings({
      url: '', accessKey: '', secretKey: '', region: '', updated_at: '2026-11-29T00:00:00Z'
    });

    expect(supabaseMock.rpc).toHaveBeenCalledExactlyOnceWith('save_app_storage_settings', {
      p_settings: {
        id: 1,
        s3_url: '',
        s3_access_key: '',
        s3_secret_key: '',
        s3_region: '',
        updated_at: expect.any(String)
      }
    });
  });

  it('reports authorization failures instead of claiming settings are empty', async () => {
    supabaseMock.rpc.mockResolvedValue({ data: null, error: { message: 'permission denied' } });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(api.appSettings.getSupabaseStorage()).resolves.toEqual({
      storageUrl: '', anonKey: '', serviceKey: '', bucket: ''
    });
    expect(warn).toHaveBeenCalledWith('Failed to load Supabase Storage settings:', 'permission denied');
    warn.mockRestore();
  });

  it.each([
    ['url', 'S3', 123],
    ['accessKey', 'S3', null],
    ['secretKey', 'S3', {}],
    ['region', 'S3', ['region']],
    ['storageUrl', 'Supabase', false],
    ['anonKey', 'Supabase', 1],
    ['serviceKey', 'Supabase', {}],
    ['bucket', 'Supabase', null]
  ])('rejects a non-string %s value for %s storage', async (field, provider, value) => {
    const save = provider === 'S3'
      ? () => api.appSettings.saveS3Settings({
        url: '', accessKey: '', secretKey: '', region: '', [field]: value
      } as any)
      : () => api.appSettings.saveSupabaseStorage({
        storageUrl: '', anonKey: '', serviceKey: '', bucket: '', [field]: value
      } as any);

    await expect(save()).rejects.toThrow('Invalid application settings payload');
    expect(supabaseMock.rpc).not.toHaveBeenCalled();
  });
});
