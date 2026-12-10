const { execute, parseCommand, inferCommands, findDeniedOption } = require('../src/agents/chatbotAgent');
const { sanitizeError } = require('../src/validators/outputFilter');

describe('inferCommands', () => {
  test.each([
    ['ls', ['ls']],
    ['date', ['date']],
    ['list the files in the current directory', ['ls']],
    ['what is the date today?', ['date']],
    ['what time is it', ['date']],
    ['hello there', []],
    ['list files in /etc', []],
  ])('%s', (input, expected) => {
    expect(inferCommands(input)).toEqual(expected);
  });
});

describe('chatbotAgent', () => {
  describe('parseCommand', () => {
    test('parses simple command', () => {
      expect(parseCommand('ls')).toEqual({ binary: 'ls', args: [] });
    });

    test('parses command with args', () => {
      expect(parseCommand('ls -la /tmp')).toEqual({ binary: 'ls', args: ['-la', '/tmp'] });
    });

    test('parses date with format', () => {
      expect(parseCommand('date +%Y-%m-%d')).toEqual({ binary: 'date', args: ['+%Y-%m-%d'] });
    });
  });

  describe('execute', () => {
    test('executes ls successfully', async () => {
      const result = await execute('ls');
      expect(result.success).toBe(true);
      expect(result.output.length).toBeGreaterThan(0);
    });

    test('executes date successfully', async () => {
      const result = await execute('date');
      expect(result.success).toBe(true);
      expect(result.output.length).toBeGreaterThan(0);
    });

    test('executes ls -la successfully', async () => {
      const result = await execute('ls -la');
      expect(result.success).toBe(true);
      expect(result.output).toContain('total');
    });

    test('blocks forbidden commands (defense in depth)', async () => {
      const result = await execute('rm -rf /tmp/test');
      expect(result.success).toBe(false);
      expect(result.error).toContain('not allowed');
    });

    test('blocks cat (defense in depth)', async () => {
      const result = await execute('cat /etc/passwd');
      expect(result.success).toBe(false);
      expect(result.error).toContain('not allowed');
    });

    test('handles ls on non-existent directory', async () => {
      const result = await execute('ls /nonexistent_dir_xyz');
      expect(result.success).toBe(false);
    });
  });
});

describe('date options that read files or set the clock', () => {
  test.each([
    'date -f .env', 'date --file=.env', 'date --fi .env', 'date -uf .env',
    'date -r /etc/passwd', 'date --ref /etc/passwd', 'date -s 2030-01-01', 'date --set=2030-01-01',
  ])('refuses %s without running it', async (cmd) => {
    const r = await execute(cmd);
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/^Option ".+" is not allowed for date\.$/);
    expect(sanitizeError(r.error)).toBe(r.error); // shown to the user as-is
  });

  test.each([
    [['+%Y-%m-%d']], [['-u']], [['-I']], [['-d', 'tomorrow']], [['-R']], [['--', '-f']],
  ])('allows %j', (args) => {
    expect(findDeniedOption('date', args)).toBeNull();
  });

  test('leaves ls options alone', () => {
    expect(findDeniedOption('ls', ['-laRf'])).toBeNull();
  });
});
