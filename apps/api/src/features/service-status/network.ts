import { PROBE_JOB } from "./targets.ts";
import { promString } from "./prometheus.ts";

// Require independent gateway evidence. One failed public URL cannot declare a WAN outage.
const monitors = 'unpoller_device_wan_monitor_availability_percent{monitor_type="icmp"}';
export const wanState = `(count(${monitors} < 50) or vector(0)) >= bool 3 and (count(${monitors}) >= 3)`;
const unreachable = `(probe_success{job=${promString(PROBE_JOB)},ingress="wan"} == 0 or probe_success{job=${promString(PROBE_JOB)},id=~"portal|website|mail"} == 0) and on() (${wanState} == 1)`;
export const serviceProbe = (selector: string) =>
  `(probe_success{${selector}} unless on(id) (${unreachable}))`;
