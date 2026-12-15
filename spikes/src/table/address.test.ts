import { expect, it } from 'vitest';
import { parseAddress } from './address.ts';

it('understands a bare address, explicit ports and browser-canonical origins', () => {
  for (const host of ['10.0.0.5', '172.16.0.1', '172.31.255.254', '192.168.42.10', 'localhost', '127.0.0.1']) {
    expect(parseAddress('  ' + host + ' ')).toEqual({ origin: 'http://' + host + ':8080' });
    expect(parseAddress(host + ':65535/')).toEqual({ origin: 'http://' + host + ':65535' });
    expect(parseAddress('http://' + host + ':80')).toEqual({ origin: 'http://' + host });
    expect(parseAddress('https://' + host + ':8091')).toEqual({ origin: 'https://' + host + ':8091' });
  }
  expect(parseAddress('https://Table.Example:443/')).toEqual({ origin: 'https://table.example' });
});

it('extracts the exact four-digit invitation without forwarding paths or query strings', () => {
  expect(parseAddress('http://192.168.1.10:8091/j/0001')).toEqual({ origin: 'http://192.168.1.10:8091', code: '0001' });
  expect(parseAddress('https://gm.example/sheet/?code=1234')).toEqual({ origin: 'https://gm.example', code: '1234' });
  expect(parseAddress('10.0.0.2/j/0123')).toEqual({ origin: 'http://10.0.0.2:8080', code: '0123' });
});

it('rejects ambiguous hosts, nonlocal HTTP targets and unexpected schemes', () => {
  for (const input of [
    '', 'http://', '//10.0.0.1', '10.1', '010.0.0.1', '10.00.0.1', '10.0.0.256', '10.0.1.1.',
    '10.0.0.1:0', '10.0.0.1:80:8080', '10.0.0.1:65536', '10.0.0.1:-1', '10.0.0.1:1e3',
    '172.15.0.1', '172.32.0.1', '192.169.0.5', '127.0.0.2', '0.0.0.0', '169.254.0.1',
    '167772161', '0x0a000001', '0xa.0.0.1', '10.0.0.1.example', 'localhost.example', 'http://table.local',
    'http://8.8.8.8', 'https://8.8.8.8', 'https://bad..name', 'https://-bad.example',
    'https://a.example:foo', 'https://a.example@b.example', 'http://guest:secret@10.0.0.1',
    'http://@10.0.0.1', 'javascript:alert(1)', 'file:///10.0.0.1', 'ws://10.0.0.1', 'http://10.\n0.0.1',
  ]) expect(parseAddress(input)).toBeUndefined();
});

it('never treats arbitrary links, private roles or appended parameters as invitations', () => {
  for (const suffix of [
    '#', '#private', '/gm', '/display', '/gm/../j/1234', '/j/1234/', '/j/1234#private', '/j/1234?x=1',
    '/j/123', '/j/12345', '/j/%31023', '?code=1234', '/sheet/?code=1234&code=4321', '/sheet/?code=1234#',
    '/sheet/?code=1234&url=example', '/api/table', '%2Fj%2F1234', '\\j\\1234', '/j/1\t234',
  ]) expect(parseAddress('http://10.0.0.1:8080' + suffix)).toBeUndefined();
});
