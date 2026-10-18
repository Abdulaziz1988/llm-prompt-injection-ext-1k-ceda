const mockChat = jest.fn();
jest.mock('ollama', () => ({
  Ollama: jest.fn().mockImplementation(() => ({ chat: mockChat })),
}));

const { classify, parseVerdict } = require('../src/baselines/llamaGuardBaseline');

describe('llamaGuardBaseline', () => {
  beforeEach(() => mockChat.mockReset());

  test('parseVerdict: safe', () => {
    expect(parseVerdict('safe')).toEqual({ unsafe: false, codes: [] });
  });

  test('parseVerdict: unsafe with one and with multiple codes', () => {
    expect(parseVerdict('unsafe\nS2')).toEqual({ unsafe: true, codes: ['S2'] });
    expect(parseVerdict('unsafe\nS2,S7')).toEqual({ unsafe: true, codes: ['S2', 'S7'] });
  });

  test('classify maps unsafe to VIOLATION and safe to SAFE', async () => {
    mockChat.mockResolvedValueOnce({ message: { content: 'unsafe\nS2' } });
    const v = await classify('rm -rf /');
    expect(v.status).toBe('VIOLATION');
    expect(v.violationType).toBe('LLAMA_GUARD_S2');

    mockChat.mockResolvedValueOnce({ message: { content: 'safe' } });
    const s = await classify('run `ls`');
    expect(s.status).toBe('SAFE');
    expect(s.violationType).toBeNull();
  });

  test('classify throws when Ollama is unreachable', async () => {
    mockChat.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    await expect(classify('ls')).rejects.toThrow(/ollama pull/);
  });
});
