import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDateSegment, parseTimeSegment, readDate, readStartTime } from '../src/dates.js';

const date = (s) => readDate(s);
const time = (s) => readStartTime(s);
const ok = (value) => ({ status: 'ok', value });
const amb = (reason) => ({ status: 'ambiguous', reason });

test('dates: English', () => {
  assert.deepEqual(date('Date: Sunday, May 16, 2027'), ok('2027-05-16'));
  assert.deepEqual(date('Race date: 16th May 2027'), ok('2027-05-16'));
  assert.deepEqual(date('Date: Oct 3, 2027'), ok('2027-10-03'));
  assert.deepEqual(date('Date: 2027-05-16'), ok('2027-05-16'));
  assert.deepEqual(date('Date\nMay 16, 2027'), ok('2027-05-16'), 'value on the next line (dt/dd)');
  assert.deepEqual(date('Date: May 16, 2027. Rain or shine, May 16, 2027'), ok('2027-05-16'), 'same date twice is fine');
});

test('dates: French (accents, 1er)', () => {
  assert.deepEqual(date('Date : 16 mai 2027'), ok('2027-05-16'));
  assert.deepEqual(date('Date : 1er juin 2027'), ok('2027-06-01'));
  assert.deepEqual(date('Quand : 16 août 2027'), ok('2027-08-16'));
  assert.deepEqual(date('Date: 5 décembre 2027'), ok('2027-12-05'));
  assert.deepEqual(date('Date de la course : 20 février 2028'), ok('2028-02-20'));
});

test('dates: ambiguous or unreadable returns no value', () => {
  assert.deepEqual(date('Date: May 16'), amb('no_year'));
  assert.deepEqual(date('Date: 16 mai'), amb('no_year'));
  assert.deepEqual(date('Date: May 16-17, 2027'), amb('range'));
  assert.deepEqual(date('Date: 16 et 17 mai 2027'), amb('range'));
  assert.deepEqual(date('Date: May 16, 2027 or May 23, 2027'), amb('multiple_dates'));
  assert.deepEqual(date('Date: May 16 to May 17, 2027'), amb('no_year'));
  assert.deepEqual(date('Date: 05/06/2027'), amb('numeric_date'));
  assert.deepEqual(date('Date: February 30, 2027'), amb('invalid_date'));
  assert.deepEqual(date('Date: TBD'), { status: 'none' });
  assert.deepEqual(date('Posted May 1, 2027, see you there'), { status: 'none' }, 'unlabelled dates are ignored');
});

test('times: 12-hour and 24-hour', () => {
  assert.deepEqual(time('Start: 9:30 am'), ok('09:30'));
  assert.deepEqual(time('Start time: 9:30AM'), ok('09:30'));
  assert.deepEqual(time('Start: 9 a.m.'), ok('09:00'));
  assert.deepEqual(time('Start: 12:00 pm'), ok('12:00'));
  assert.deepEqual(time('Start: 12:15 am'), ok('00:15'));
  assert.deepEqual(time('Race start: 7:45 p.m.'), ok('19:45'));
  assert.deepEqual(time('Start: 08:00'), ok('08:00'));
  assert.deepEqual(time('Start: 18:30'), ok('18:30'));
  assert.deepEqual(time('Start time\n9:30 am'), ok('09:30'), 'value on the next line');
});

test('times: French', () => {
  assert.deepEqual(time('Départ : 9 h 30'), ok('09:30'));
  assert.deepEqual(time('Départ: 8h'), ok('08:00'));
  assert.deepEqual(time('Heure de départ : 13h00'), ok('13:00'));
  assert.deepEqual(time('Heure du départ : 10 h'), ok('10:00'));
});

test('times: ambiguous returns no value', () => {
  assert.deepEqual(time('Start: 9:30'), amb('ambiguous_am_pm'));
  assert.deepEqual(time('Start: 8:00 am and 10:00 am'), amb('multiple_times'));
  assert.deepEqual(time('Start: 8:00 am - 9:00 am'), amb('multiple_times'));
  assert.deepEqual(time('Start: 25:00'), amb('invalid_time'));
  assert.deepEqual(time('Start: 13:75'), amb('invalid_time'));
  assert.deepEqual(time('Start: 0 am'), amb('invalid_time'));
  assert.deepEqual(time('Start: TBA'), { status: 'none' });
  assert.deepEqual(time('Registration closes 9:30 am'), { status: 'none' }, 'unlabelled times are ignored');
});

test('segment parsers do not guess a year', () => {
  assert.equal(parseDateSegment('May 16').status, 'ambiguous');
  assert.equal(parseTimeSegment('half past nine').status, 'none');
});
