<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";

const props = defineProps<{
  series: { date: string; registered: number; active: number }[];
}>();
const container = ref<HTMLElement>();
const chartWidth = ref(720);
let resizeObserver: ResizeObserver | undefined;
onMounted(() => {
  const measure = () => {
    if (container.value?.clientWidth)
      chartWidth.value = Math.max(250, container.value.clientWidth);
  };
  measure();
  if (typeof ResizeObserver !== "undefined" && container.value) {
    resizeObserver = new ResizeObserver(measure);
    resizeObserver.observe(container.value);
  }
});
onBeforeUnmount(() => resizeObserver?.disconnect());

const maximum = computed(() => {
  const highest = Math.max(
    0,
    ...props.series.flatMap((point) => [point.registered, point.active]),
  );
  if (highest <= 3) return 3;
  const magnitude = 10 ** Math.floor(Math.log10(highest / 3));
  return Math.ceil(highest / 3 / magnitude) * magnitude * 3;
});
const ticks = computed(() =>
  Array.from({ length: 4 }, (_, index) => ({
    value: maximum.value - (maximum.value / 3) * index,
    y: 26 + (210 / 3) * index,
  })),
);
const plotLeft = computed(() =>
  Math.max(38, String(maximum.value).length * 7 + 12),
);
const plotRight = computed(() => chartWidth.value - 12);
const points = computed(() =>
  props.series.map((point, index) => ({
    ...point,
    x:
      props.series.length === 1
        ? (plotLeft.value + plotRight.value) / 2
        : plotLeft.value +
          (index / (props.series.length - 1)) *
            (plotRight.value - plotLeft.value),
    registeredY: 236 - (point.registered / maximum.value) * 210,
    activeY: 236 - (point.active / maximum.value) * 210,
  })),
);
const registeredLine = computed(() =>
  points.value.map((point) => `${point.x},${point.registeredY}`).join(" "),
);
const activeLine = computed(() =>
  points.value.map((point) => `${point.x},${point.activeY}`).join(" "),
);
const labels = computed(() => {
  const indexes = new Set([
    0,
    Math.floor((props.series.length - 1) / 2),
    props.series.length - 1,
  ]);
  return points.value.filter((_, index) => indexes.has(index));
});
const hasActivity = computed(() =>
  props.series.some((point) => point.registered > 0 || point.active > 0),
);
const count = (value: number) => new Intl.NumberFormat("zh-CN").format(value);
</script>

<template>
  <div ref="container" class="admin-trend-chart">
    <svg
      :viewBox="`0 0 ${chartWidth} 278`"
      role="img"
      aria-labelledby="admin-trend-title admin-trend-description"
      preserveAspectRatio="xMidYMid meet"
    >
      <title id="admin-trend-title">每日新增注册与活跃用户趋势</title>
      <desc id="admin-trend-description">
        横轴为日期，纵轴为人数，从零开始。蓝线为新增注册，灰线为活跃用户。
        {{
          hasActivity
            ? "完整数据见下方无障碍表格。"
            : "此期间暂无新增注册或活跃记录。"
        }}
      </desc>
      <g v-for="tick in ticks" :key="tick.y" class="admin-chart-grid">
        <line :x1="plotLeft" :x2="plotRight" :y1="tick.y" :y2="tick.y" />
        <text :x="plotLeft - 11" :y="tick.y + 4" text-anchor="end">
          {{ count(tick.value) }}
        </text>
      </g>
      <polyline
        v-if="points.length"
        class="admin-chart-line admin-chart-line-active"
        :points="activeLine"
        vector-effect="non-scaling-stroke"
      />
      <polyline
        v-if="points.length"
        class="admin-chart-line admin-chart-line-registered"
        :points="registeredLine"
        vector-effect="non-scaling-stroke"
      />
      <g v-for="point in points" :key="point.date">
        <circle
          class="admin-chart-point admin-chart-point-active"
          :cx="point.x"
          :cy="point.activeY"
          r="3.5"
        >
          <title>{{ point.date }}：活跃 {{ count(point.active) }} 人</title>
        </circle>
        <circle
          class="admin-chart-point admin-chart-point-registered"
          :cx="point.x"
          :cy="point.registeredY"
          r="3.5"
        >
          <title>
            {{ point.date }}：新增注册 {{ count(point.registered) }} 人
          </title>
        </circle>
      </g>
      <text
        v-for="(point, index) in labels"
        :key="point.date"
        class="admin-chart-date"
        :x="point.x"
        y="266"
        :text-anchor="
          index === 0 ? 'start' : index === labels.length - 1 ? 'end' : 'middle'
        "
      >
        {{ point.date.slice(5).replace("-", "/") }}
      </text>
    </svg>
    <p v-if="!hasActivity" class="admin-chart-empty">
      此期间暂无新增或活跃记录
    </p>
    <table class="admin-sr-only">
      <caption>
        每日用户趋势明细，单位：人
      </caption>
      <thead>
        <tr>
          <th scope="col">日期</th>
          <th scope="col">新增注册</th>
          <th scope="col">活跃用户</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="point in series" :key="point.date">
          <th scope="row">{{ point.date }}</th>
          <td>{{ point.registered }}</td>
          <td>{{ point.active }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
