package com.stellatalk.app;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffXfermode;
import android.graphics.Rect;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Base64;
import android.view.View;
import android.widget.RemoteViews;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "TaskNotifications")
public class TaskNotificationsPlugin extends Plugin {
    private static final String CHANNEL_ID = "stellatalk-task-results-v2";
    private static final String OPEN_ACTION = "com.stellatalk.app.TASK_MESSAGE_OPEN";
    private static final String CONVERSATION_EXTRA = "stellatalk.task.conversation";
    private static final String MOMENT_EXTRA = "stellatalk.moment.id";
    private JSObject launchAction;

    @Override
    public void load() {
        launchAction = consumeAction(getActivity() == null ? null : getActivity().getIntent());
    }

    @Override
    protected synchronized void handleOnNewIntent(Intent intent) {
        JSObject event = consumeAction(intent);
        if (event != null) {
            // A newer tap supersedes an unconsumed cold-start action.
            launchAction = null;
            notifyListeners("messageActionPerformed", event, true);
        }
    }

    private JSObject consumeAction(Intent intent) {
        if (intent == null) return null;
        if (NativeTaskSchedulerPlugin.ACTION_SHOW_TASKS.equals(intent.getAction())) {
            // Consume the delivered Intent, not its reusable system PendingIntent.
            intent.setAction(null);
            JSObject event = new JSObject();
            event.put("showTasks", true);
            return event;
        }
        if (!OPEN_ACTION.equals(intent.getAction())) return null;
        String conversation = intent.getStringExtra(CONVERSATION_EXTRA);
        String moment = intent.getStringExtra(MOMENT_EXTRA);
        intent.removeExtra(CONVERSATION_EXTRA);
        intent.removeExtra(MOMENT_EXTRA);
        if (moment != null && !moment.isEmpty() && moment.length() <= 300) {
            JSObject event = new JSObject();
            event.put("momentId", moment);
            return event;
        }
        if (conversation == null || conversation.isEmpty() || conversation.length() > 300) return null;
        JSObject event = new JSObject();
        event.put("conversationId", conversation);
        return event;
    }

    @PluginMethod
    public synchronized void getLaunchConversation(PluginCall call) {
        JSObject result = launchAction == null ? new JSObject() : launchAction;
        launchAction = null;
        call.resolve(result);
    }

    private static NotificationManager manager(Context context) {
        return (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
    }

    private static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = manager(context);
        // Preserve user choices: never retune an existing notification channel.
        if (manager.getNotificationChannel(CHANNEL_ID) != null) return;
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID, "聊天消息提醒", NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription("AI 主动来信和定时任务的聊天消息");
        channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        channel.enableVibration(true);
        channel.setSound(Settings.System.DEFAULT_NOTIFICATION_URI, new AudioAttributes.Builder()
            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
            .setUsage(AudioAttributes.USAGE_NOTIFICATION).build());
        manager.createNotificationChannel(channel);
    }

    private static boolean appNotificationsEnabled(Context context) {
        if (!NotificationManagerCompat.from(context).areNotificationsEnabled()) return false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
            && ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) return false;
        return true;
    }

    private static boolean enabled(Context context) {
        if (!appNotificationsEnabled(context)) return false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = manager(context).getNotificationChannel(CHANNEL_ID);
            return channel != null && channel.getImportance() != NotificationManager.IMPORTANCE_NONE;
        }
        return true;
    }

    static boolean canPostMessages(Context context) {
        try { ensureChannel(context); return enabled(context); }
        catch (Exception ignored) { return false; }
    }

    static boolean canShowHeadsUp(Context context) {
        try {
            ensureChannel(context);
            if (!enabled(context)) return false;
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true;
            NotificationChannel channel = manager(context).getNotificationChannel(CHANNEL_ID);
            return channel != null && channel.getImportance() >= NotificationManager.IMPORTANCE_HIGH;
        } catch (Exception ignored) { return false; }
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        try {
            ensureChannel(getContext());
            JSObject result = new JSObject();
            result.put("enabled", enabled(getContext()));
            // Delivery permission alone does not mean Android will show a heads-up banner.
            result.put("headsUpEnabled", canShowHeadsUp(getContext()));
            call.resolve(result);
        } catch (Exception ignored) {
            call.reject("无法读取系统消息提醒设置");
        }
    }

    private static String text(String value, String fallback, int limit) {
        if (value == null) return fallback;
        String clean = value.replaceAll("[\\p{Cntrl}\\u202a-\\u202e\\u2066-\\u2069]", " ")
            .replaceAll("\\s+", " ").trim();
        if (clean.isEmpty()) return fallback;
        int count = clean.codePointCount(0, clean.length());
        return count > limit ? clean.substring(0, clean.offsetByCodePoints(0, limit - 1)) + "…" : clean;
    }

    private static Bitmap avatar(String data, String name) {
        Bitmap decoded = null;
        try {
            if (data != null && data.length() <= 2800000
                && data.matches("^data:image/(png|jpeg|webp);base64,[A-Za-z0-9+/=\\r\\n]+$")) {
                byte[] bytes = Base64.decode(data.substring(data.indexOf(',') + 1), Base64.DEFAULT);
                if (bytes.length <= 2097152) {
                    BitmapFactory.Options bounds = new BitmapFactory.Options();
                    bounds.inJustDecodeBounds = true;
                    BitmapFactory.decodeByteArray(bytes, 0, bytes.length, bounds);
                    if (bounds.outWidth > 0 && bounds.outHeight > 0
                        && bounds.outWidth <= 8192 && bounds.outHeight <= 8192
                        && (long) bounds.outWidth * bounds.outHeight <= 16777216) {
                        BitmapFactory.Options options = new BitmapFactory.Options();
                        options.inSampleSize = 1;
                        while (Math.max(bounds.outWidth, bounds.outHeight) / options.inSampleSize > 256)
                            options.inSampleSize *= 2;
                        decoded = BitmapFactory.decodeByteArray(bytes, 0, bytes.length, options);
                    }
                }
            }
            Bitmap result = Bitmap.createBitmap(128, 128, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(result);
            Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
            paint.setColor(Color.rgb(125, 105, 160));
            canvas.drawCircle(64, 64, 64, paint);
            if (decoded != null) {
                paint.setXfermode(new PorterDuffXfermode(PorterDuff.Mode.SRC_IN));
                int edge = Math.min(decoded.getWidth(), decoded.getHeight());
                int left = (decoded.getWidth() - edge) / 2;
                int top = (decoded.getHeight() - edge) / 2;
                canvas.drawBitmap(decoded, new Rect(left, top, left + edge, top + edge),
                    new Rect(0, 0, 128, 128), paint);
            } else {
                paint.setColor(Color.WHITE);
                paint.setTextSize(48);
                paint.setTextAlign(Paint.Align.CENTER);
                String initials = "";
                if (data != null && data.length() <= 1000) {
                    String value = data.trim();
                    if (!value.matches("(?i)^[a-z][a-z0-9+.-]*:.*")
                        && value.indexOf('/') < 0 && value.indexOf('\\') < 0)
                        initials = text(value, "", 16);
                }
                if (initials.isEmpty()) {
                    int count = Math.min(2, name.codePointCount(0, name.length()));
                    initials = name.substring(0, name.offsetByCodePoints(0, count));
                }
                float width = paint.measureText(initials);
                if (width > 112) paint.setTextSize(48 * 112 / width);
                Paint.FontMetrics metrics = paint.getFontMetrics();
                canvas.drawText(initials, 64, 64 - (metrics.ascent + metrics.descent) / 2, paint);
            }
            return result;
        } catch (Exception ignored) {
            return null;
        } finally {
            if (decoded != null) decoded.recycle();
        }
    }

    @PluginMethod
    public void sendMessage(PluginCall call) {
        JSObject result = new JSObject();
        boolean testOnly = Boolean.TRUE.equals(call.getBoolean("testOnly"));
        if (!testOnly && isApplicationVisible()) {
            result.put("shown", false);
            call.resolve(result);
            return;
        }
        String moment = call.getString("momentId");
        if (moment != null) {
            result.put("shown", MomentsInboxPlugin.postOnce(getContext(), call.getString("momentAccountId"),
                moment, call.getString("senderName"), call.getString("body"), call.getString("avatar")));
            call.resolve(result);
            return;
        }
        result.put("shown", postMessage(getContext(), call.getInt("id", 1),
            call.getString("senderName", call.getString("title", "樱绊")),
            call.getString("body"), call.getString("avatar"),
            call.getString("conversationTitle"), call.getString("conversationId"), null, testOnly));
        call.resolve(result);
    }

    private static RemoteViews messageView(Context context, int layout, String title,
        String body, Bitmap avatar) {
        RemoteViews view = new RemoteViews(context.getPackageName(), layout);
        view.setTextViewText(R.id.task_notification_sender, title);
        view.setTextViewText(R.id.task_notification_body, body);
        if (avatar != null) view.setImageViewBitmap(R.id.task_notification_avatar, avatar);
        else view.setViewVisibility(R.id.task_notification_avatar, View.GONE);
        return view;
    }

    /** Show the actual AI avatar in compact, expanded and heads-up message content. */
    static boolean postMessage(Context context, int id, String name, String content,
        String avatarData, String groupTitle, String conversationId) {
        return postMessage(context, id, name, content, avatarData, groupTitle, conversationId, null, false);
    }

    /** A distinct card and deep link for every published post. */
    static boolean postMoment(Context context, int id, String name, String content,
        String avatarData, String momentId) {
        if (momentId == null || momentId.isEmpty() || momentId.length() > 300) return false;
        return postMessage(context, id, name, content, avatarData, "", null, momentId, false);
    }

    static boolean isApplicationVisible() {
        return ProactiveInboxPlugin.foreground || MomentsInboxPlugin.foreground;
    }

    private static boolean postMessage(Context context, int id, String name, String content,
        String avatarData, String groupTitle, String conversationId, String momentId, boolean testOnly) {
        try {
            if (!testOnly && isApplicationVisible()) return false;
            ensureChannel(context);
            if (!enabled(context) || id <= 0) return false;
            String senderName = text(name, "樱绊", 80);
            String body = text(content, "收到一条新消息", 1500);
            String conversationTitle = text(groupTitle, "", 80);
            String title = conversationTitle.isEmpty() ? senderName
                : senderName + " · " + conversationTitle;
            if (momentId != null) title = senderName + " 发布了新动态";
            Bitmap avatar = avatar(avatarData, senderName);
            RemoteViews compact = messageView(context, R.layout.notification_ai_message,
                title, body, avatar);
            RemoteViews expanded = messageView(context, R.layout.notification_ai_message_expanded,
                title, body, avatar);
            Intent intent = new Intent(context, MainActivity.class)
                .setAction(OPEN_ACTION)
                .setData(Uri.parse("stellatalk://notification/" + id))
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            if (conversationId != null && conversationId.length() <= 300)
                intent.putExtra(CONVERSATION_EXTRA, conversationId);
            if (momentId != null) intent.putExtra(MOMENT_EXTRA, momentId);
            PendingIntent tap = PendingIntent.getActivity(context, id, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            Notification publicVersion = new NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_stellatalk)
                .setContentTitle("樱绊").setContentText("收到一条新消息")
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC).build();
            NotificationCompat.Builder notification = new NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_stellatalk)
                .setContentTitle(title).setContentText(body)
                // MessagingStyle on some OEMs hides the sender icon until expansion.
                // Keep the avatar in the actual content for every presentation size.
                .setStyle(new NotificationCompat.DecoratedCustomViewStyle())
                .setCustomContentView(compact)
                .setCustomBigContentView(expanded)
                .setCustomHeadsUpContentView(compact)
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setPublicVersion(publicVersion).setAutoCancel(true)
                .setContentIntent(tap);
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O)
                notification.setDefaults(Notification.DEFAULT_ALL);
            if (momentId != null) notification.setOnlyAlertOnce(true);
            // Bitmap decoding and bridge work may finish after the user has reopened the app.
            if (!testOnly && isApplicationVisible()) return false;
            NotificationManagerCompat.from(context).notify(id, notification.build());
            return true;
        } catch (Exception ignored) {
            // A delivery failure must not fail an otherwise successful chat task.
        }
        return false;
    }

    /** A failed/skipped task is a system status, never a fabricated AI reply. */
    static boolean postTaskStatus(Context context, int id, String title, String body, String conversationId) {
        try {
            if (isApplicationVisible()) return false;
            ensureChannel(context);
            if (!enabled(context) || id <= 0) return false;
            Intent intent = new Intent(context, MainActivity.class)
                .setAction(OPEN_ACTION)
                .setData(Uri.parse("stellatalk://notification/" + id))
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            if (conversationId != null && !conversationId.isEmpty() && conversationId.length() <= 300)
                intent.putExtra(CONVERSATION_EXTRA, conversationId);
            PendingIntent tap = PendingIntent.getActivity(context, id, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            String detail = text(body, "请打开定时任务查看运行记录。", 1500);
            Notification publicVersion = new NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_stellatalk)
                .setContentTitle("定时任务运行提醒").setContentText("打开樱绊查看详情")
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC).build();
            NotificationCompat.Builder notification = new NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_stat_stellatalk)
                .setContentTitle(text(title, "定时任务运行提醒", 80)).setContentText(detail)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(detail))
                .setCategory(NotificationCompat.CATEGORY_STATUS)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setPublicVersion(publicVersion).setAutoCancel(true).setContentIntent(tap);
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O)
                notification.setDefaults(Notification.DEFAULT_ALL);
            if (isApplicationVisible()) return false;
            NotificationManagerCompat.from(context).notify(id, notification.build());
            return true;
        } catch (Exception ignored) {
            return false;
        }
    }

    @PluginMethod
    public void openSettings(PluginCall call) {
        JSObject result = new JSObject();
        result.put("opened", false);
        try {
            ensureChannel(getContext());
            Intent intent;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                intent = new Intent(appNotificationsEnabled(getContext())
                    ? Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS
                    : Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
                if (appNotificationsEnabled(getContext())) intent.putExtra(Settings.EXTRA_CHANNEL_ID, CHANNEL_ID);
            } else {
                intent = new Intent("android.settings.APP_NOTIFICATION_SETTINGS")
                    .putExtra("app_package", getContext().getPackageName())
                    .putExtra("app_uid", getContext().getApplicationInfo().uid);
            }
            try {
                getActivity().startActivity(intent);
            } catch (Exception ignored) {
                getActivity().startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + getContext().getPackageName())));
            }
            result.put("opened", true);
        } catch (Exception ignored) {}
        call.resolve(result);
    }
}
