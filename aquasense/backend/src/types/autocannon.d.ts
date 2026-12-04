declare module 'autocannon' {
  interface AutocannonOptions {
    url: string;
    connections?: number;
    duration?: number;
  }
  interface AutocannonResult {
    requests: { total: number; average: number };
    errors: number;
    non2xx: number;
    latency: { average: number; p50: number; p97_5: number; p99: number; max: number };
  }
  function autocannon(opts: AutocannonOptions): Promise<AutocannonResult>;
  export default autocannon;
}
