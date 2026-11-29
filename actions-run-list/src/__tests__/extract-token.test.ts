import { extractPresentedToken } from '../utils/extract-token.js';

describe('extractPresentedToken', () => {
  it('prefers the dedicated header', () => {
    expect(
      extractPresentedToken({
        authorizationHeader: 'Bearer other',
        runTokenHeader: 'from-header'
      })
    ).toBe('from-header');
  });

  it('parses Bearer tokens', () => {
    expect(
      extractPresentedToken({
        authorizationHeader: 'Bearer abc',
        runTokenHeader: undefined
      })
    ).toBe('abc');
  });

  it('rejects missing or empty credentials', () => {
    expect(
      extractPresentedToken({
        authorizationHeader: undefined,
        runTokenHeader: undefined
      })
    ).toBeUndefined();
    expect(
      extractPresentedToken({
        authorizationHeader: 'Basic x',
        runTokenHeader: undefined
      })
    ).toBeUndefined();
    expect(
      extractPresentedToken({
        authorizationHeader: 'Bearer ',
        runTokenHeader: undefined
      })
    ).toBeUndefined();
  });
});
