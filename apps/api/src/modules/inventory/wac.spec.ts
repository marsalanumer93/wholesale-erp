import { movingAverage } from './wac';
import { allocate, d, sum } from '../../common/money';

describe('movingAverage', () => {
  it('applies the weighted-average formula', () => {
    // (100 × 0.30 + 50 × 0.40) / 150 = 0.333333…
    expect(movingAverage(100, '0.30', 50, '0.40').toString()).toBe('0.333333');
    expect(movingAverage(10, 5, 10, 7).toString()).toBe('6');
  });
  it('uses the receipt cost when there is no positive stock', () => {
    expect(movingAverage(0, 9, 10, '2.5').toString()).toBe('2.5');
    expect(movingAverage(-5, 9, 10, '2.5').toString()).toBe('2.5');
  });
  it('outbound / zero quantity never changes the average', () => {
    expect(movingAverage(10, '1.234567', -3, 99).toString()).toBe('1.234567');
    expect(movingAverage(10, '1.234567', 0, 99).toString()).toBe('1.234567');
  });
  it('never uses floating point', () => {
    expect(movingAverage('0.1', '0.2', '0.2', '0.1').toString()).toBe('0.133333');
  });
});

describe('allocate (freight / tax spreading)', () => {
  it('parts always sum exactly to the total', () => {
    const parts = allocate('10.00', [1, 1, 1]);
    expect(parts.map(String)).toEqual(['3.34', '3.33', '3.33']);
    expect(sum(parts).toString()).toBe('10');
  });
  it('is proportional to weights', () => {
    const parts = allocate('100', [d(30), d(70)]);
    expect(parts.map(String)).toEqual(['30', '70']);
  });
  it('splits evenly when all weights are zero', () => {
    expect(sum(allocate('5', [0, 0])).toString()).toBe('5');
  });
});
