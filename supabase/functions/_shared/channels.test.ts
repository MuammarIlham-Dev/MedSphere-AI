import { assertEquals } from 'jsr:@std/assert@1';
import { bloodCityChannel, normalizeCitySlug, sosOperatorChannel } from './channels.ts';

Deno.test('normalizeCitySlug normalizes mixed-case, whitespace, null, and empty cities', () => {
  assertEquals(normalizeCitySlug('Dhaka'), 'dhaka');
  assertEquals(normalizeCitySlug('  Chattogram  '), 'chattogram');
  assertEquals(normalizeCitySlug(''), 'national');
  assertEquals(normalizeCitySlug('   '), 'national');
  assertEquals(normalizeCitySlug(null), 'national');
  assertEquals(normalizeCitySlug(undefined), 'national');
});

Deno.test('channel helpers produce consistent canonical Ably channel names', () => {
  assertEquals(sosOperatorChannel('Dhaka'), 'sos:operator:dhaka');
  assertEquals(sosOperatorChannel(' dhaka '), 'sos:operator:dhaka');
  assertEquals(sosOperatorChannel(null), 'sos:operator:national');

  assertEquals(bloodCityChannel('Sylhet'), 'chat:blood:city:sylhet');
  assertEquals(bloodCityChannel('  SYLHET '), 'chat:blood:city:sylhet');
  assertEquals(bloodCityChannel(undefined), 'chat:blood:city:national');
});
