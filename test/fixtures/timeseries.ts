import type { SentryTimeseriesRaw } from "../../src/types.ts";

const TEN_MINUTES = 10 * 60 * 1000;

export const zeros = (count: number): number[] => new Array<number>(count).fill(0);

export function timeseries(now: Date, hours: number[], tail: number[], partial = 0): SentryTimeseriesRaw {
  const current = Math.floor(now.getTime() / TEN_MINUTES) * TEN_MINUTES;
  const complete = [...zeros(4), ...hours.flatMap((count) => [count, 0, 0, 0, 0, 0]), ...tail];
  const start = current - complete.length * TEN_MINUTES;
  return {
    timeSeries: [
      {
        values: [
          { timestamp: start - TEN_MINUTES, value: 0, incomplete: true },
          ...complete.map((value, index) => ({ timestamp: start + index * TEN_MINUTES, value, incomplete: false })),
          { timestamp: current, value: partial, incomplete: true },
        ],
      },
    ],
  };
}

export const designHours = {
  clientPortal: [0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  billingApi: [2, 1, 3, 1, 2, 0, 1, 2, 3, 2, 1, 2, 1, 2, 3, 1, 2, 1, 2, 1, 0, 1, 0],
  meterReadings: [0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0],
  mobileBackend: [0, 1, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0],
  opsScripts: [0, 0, 1, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 0, 0, 0],
};

export function designSentry(now: Date): Record<string, SentryTimeseriesRaw> {
  return {
    "billing-api": timeseries(now, designHours.billingApi, [0, 0, 1, 0, 0, 0]),
    "marketing-site": timeseries(now, zeros(23), zeros(6)),
    "meter-readings": timeseries(now, designHours.meterReadings, zeros(6)),
    "client-portal": timeseries(now, designHours.clientPortal, [0, 1, 0, 2, 4, 12], 2),
    "mobile-backend": timeseries(now, designHours.mobileBackend, zeros(6)),
    "ops-scripts": timeseries(now, designHours.opsScripts, zeros(6)),
  };
}

export const designSentryProjects = {
  "acme/billing-api": { id: "101", slug: "billing-api" },
  "acme/marketing-site": { id: "102", slug: "marketing-site" },
  "acme/meter-readings": { id: "103", slug: "meter-readings" },
  "acme/client-portal-web": { id: "104", slug: "client-portal-web" },
  "acme/client-portal-api": { id: "105", slug: "client-portal-api" },
  "acme-eu/mobile-backend": { id: "201", slug: "mobile-backend" },
  "acme/ops-scripts": { id: "106", slug: "ops-scripts" },
};
