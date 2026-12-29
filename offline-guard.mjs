// Fail closed on accidental use of the default HTTP fetch in offline tests.
// Fixture adapters receive their own synthetic fetch. This is not an OS
// network sandbox; run the suite on an isolated developer runner as well.
globalThis.fetch = async () => {
  throw new Error('OFFLINE_ONLY: global fetch is disabled for this process');
};
