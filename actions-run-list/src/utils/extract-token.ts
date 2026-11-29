export const extractPresentedToken = (input: {
  authorizationHeader: string | undefined;
  runTokenHeader: string | undefined;
}): string | undefined => {
  if (input.runTokenHeader !== undefined && input.runTokenHeader.length > 0) {
    return input.runTokenHeader;
  }
  const auth = input.authorizationHeader;
  if (auth === undefined) {
    return undefined;
  }
  const prefix = 'Bearer ';
  if (auth.startsWith(prefix) === false) {
    return undefined;
  }
  const token = auth.slice(prefix.length).trim();
  if (token.length === 0) {
    return undefined;
  }
  return token;
};
