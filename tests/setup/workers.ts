export const TEST_WORKERS = 4;

export function workerDatabase(id: number | string): string {
  return `krikbuzz_test_${id}`;
}
