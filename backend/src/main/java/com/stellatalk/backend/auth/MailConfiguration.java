package com.stellatalk.backend.auth;

import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Profile;
import org.springframework.mail.SimpleMailMessage;
import org.springframework.mail.javamail.JavaMailSender;

@Configuration
public class MailConfiguration {
    @Bean
    @Profile("local")
    @ConditionalOnProperty(name = "app.mail.mode", havingValue = "console")
    EmailDelivery consoleEmailDelivery() {
        return new EmailDelivery() {
            @Override
            public void sendVerificationCode(String recipient, String code, long expiresInMinutes) {
                LoggerFactory.getLogger("LocalVerificationMail")
                        .info("Development verification code for {}: {} (expires in {} minutes)",
                                recipient, code, expiresInMinutes);
            }

            @Override
            public void sendPasswordResetCode(String recipient, String code, long expiresInMinutes) {
                LoggerFactory.getLogger("LocalVerificationMail")
                        .info("Development password reset code for {}: {} (expires in {} minutes)",
                                recipient, code, expiresInMinutes);
            }
        };
    }

    @Bean
    @ConditionalOnProperty(name = "app.mail.mode", havingValue = "smtp", matchIfMissing = true)
    EmailDelivery smtpEmailDelivery(JavaMailSender mailSender, @Value("${app.mail.from}") String from) {
        return new EmailDelivery() {
            @Override
            public void sendVerificationCode(String recipient, String code, long expiresInMinutes) {
                SimpleMailMessage message = new SimpleMailMessage();
                message.setFrom(from);
                message.setTo(recipient);
                message.setSubject("樱绊 邮箱验证码");
                message.setText("你的 樱绊 验证码是：" + code + "\n\n验证码将在 " + expiresInMinutes
                        + " 分钟后失效。若这不是你的操作，请忽略此邮件。");
                mailSender.send(message);
            }

            @Override
            public void sendPasswordResetCode(String recipient, String code, long expiresInMinutes) {
                SimpleMailMessage message = new SimpleMailMessage();
                message.setFrom(from);
                message.setTo(recipient);
                message.setSubject("樱绊 密码重置验证码");
                message.setText("你的 樱绊 密码重置验证码是：" + code + "\n\n验证码将在 " + expiresInMinutes
                        + " 分钟后失效。重置密码后，其他设备上的登录会立即失效。"
                        + "若这不是你的操作，请忽略此邮件，并考虑尽快修改密码。");
                mailSender.send(message);
            }
        };
    }
}
