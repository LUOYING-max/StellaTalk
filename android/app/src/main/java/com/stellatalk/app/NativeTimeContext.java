package com.stellatalk.app;

import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

/** Pure calendar/time metadata shared by the headless task prompt and local unit tests. */
final class NativeTimeContext {
    static final String MESSAGE_TIME_GUIDANCE = "以下时间信息由应用提供，仅作为内部参考，不属于用户发言或回复示例。普通聊天直接回应消息内容，不主动报日期、时间、星期、时区，也不要解释时间元数据；只有用户明确询问或当前任务确实需要时才自然使用相关时间。历史消息中的“今天/明天”等相对日期按该条发送时间理解，当前日期以本次请求时间为准。必须根据用户当地当前时间选择早晚问候，深夜不要说早上好。按每条消息的发送日期理解今天、昨天、明天和周几；跨午夜、跨年后不能沿用旧日期。间隔很久时不能说刚才或接着；历史中的计划不等于已完成，过去提到睡觉或工作不代表用户此刻仍在做。没有实时事件信息不能捏造事件；用户询问具体时间时，按本次请求的内部当前时间回答。";
    private NativeTimeContext() {}

    static TimeZone zone(String id) {
        if (id != null) for (String candidate : TimeZone.getAvailableIDs())
            if (candidate.equals(id)) return TimeZone.getTimeZone(id);
        return TimeZone.getDefault();
    }

    private static String format(long instant, String pattern, TimeZone zone) {
        SimpleDateFormat format = new SimpleDateFormat(pattern, Locale.ROOT);
        format.setTimeZone(zone);
        return format.format(new Date(instant));
    }

    static String daypart(int hour) {
        if (hour < 6) return "凌晨";
        if (hour < 9) return "早晨";
        if (hour < 12) return "上午";
        if (hour < 14) return "中午";
        if (hour < 18) return "下午";
        if (hour < 23) return "晚上";
        return "深夜";
    }

    static String message(long instant, TimeZone timeZone) {
        if (instant <= 0) return "发送时间未知";
        TimeZone zone = timeZone == null ? TimeZone.getDefault() : timeZone;
        Calendar calendar = Calendar.getInstance(zone, Locale.ROOT);
        calendar.setTimeInMillis(instant);
        String[] weekdays = {"星期日", "星期一", "星期二", "星期三", "星期四", "星期五", "星期六"};
        int offset = zone.getOffset(instant) / (60 * 1000);
        return format(instant, "yyyy-MM-dd HH:mm:ss", zone) + " " + weekdays[calendar.get(Calendar.DAY_OF_WEEK) - 1]
            + "；" + zone.getID() + String.format(Locale.ROOT, "（UTC%s%02d:%02d）", offset < 0 ? "-" : "+",
                Math.abs(offset) / 60, Math.abs(offset) % 60);
    }

    static String current(long now, TimeZone timeZone) {
        TimeZone zone = timeZone == null ? TimeZone.getDefault() : timeZone;
        String stamp = message(now, zone);
        int separator = stamp.indexOf('；');
        Calendar calendar = Calendar.getInstance(zone, Locale.ROOT);
        calendar.setTimeInMillis(now);
        int hour = calendar.get(Calendar.HOUR_OF_DAY);
        String today = format(now, "yyyy-MM-dd", zone);
        calendar.add(Calendar.DATE, -1);
        String yesterday = format(calendar.getTimeInMillis(), "yyyy-MM-dd", zone);
        calendar.add(Calendar.DATE, 2);
        String tomorrow = format(calendar.getTimeInMillis(), "yyyy-MM-dd", zone);
        return "当前日期和时间：" + stamp.substring(0, separator) + "\n时区：" + stamp.substring(separator + 1)
            + "\n当前时段：" + daypart(hour)
            + "\n当地日期：昨天 " + yesterday + "；今天 " + today + "；明天 " + tomorrow
            + "\n这是应用提供的内部时间参照，用于理解今天、昨天、明天等相对时间，不是用户要求报时。";
    }

    static String elapsed(long later, long earlier) {
        if (earlier <= 0 || later <= 0) return "时间未知";
        if (later < earlier) return "时间顺序不确定，可能存在设备时钟差异";
        long minutes = (later - earlier) / 60_000;
        if (minutes == 0) return "不到1分钟";
        long days = minutes / 1440, hours = minutes % 1440 / 60, remainder = minutes % 60;
        return (days > 0 ? days + "天" : "") + (hours > 0 ? hours + "小时" : "")
            + (remainder > 0 ? remainder + "分钟" : "");
    }

    static String scheduledSummary(long now, long triggeredAt, long previousUserAt, long previousMessageAt, TimeZone zone) {
        return "【系统定时触发，非用户刚发消息】\n本次系统触发时间：" + message(triggeredAt, zone)
            + "\n上一条用户发言时间：" + message(previousUserAt, zone)
            + "\n系统触发距上一条用户发言：" + elapsed(triggeredAt, previousUserAt)
            + "\n上一条对话消息时间：" + message(previousMessageAt, zone)
            + "\n本次请求距上一条对话消息：" + elapsed(now, previousMessageAt)
            + "\n系统触发距当前请求：" + elapsed(now, triggeredAt)
            + "\n下面的定时提示由应用按用户预先保存的任务发起，不意味着用户此刻在线、刚刚打字或正在做任何事。主动来信应符合当地时段，自然简短，不编造用户当前状态。";
    }
}
