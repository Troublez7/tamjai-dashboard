import 'dotenv/config';
import express from 'express';
import {
  Client,
  GatewayIntentBits,
  Partials,
  EmbedBuilder,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  ButtonBuilder,
  ButtonStyle,
  PermissionFlagsBits,
  ChannelType,
  Routes,
  AttachmentBuilder, // [PAY]
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle
} from 'discord.js';
import { REST } from '@discordjs/rest';
import { createClient } from '@supabase/supabase-js';
import Stripe from 'stripe'; // [PAY]
import { parseReport } from './parser.js';

// [PAY] เพิ่ม key ของ Stripe ในรายการที่ต้องมี
const required = [
  'DISCORD_BOT_TOKEN',
  'SUPABASE_URL',
  'SUPABASE_SERVICE_ROLE_KEY',
  'STRIPE_SECRET_KEY',
  'STRIPE_WEBHOOK_SECRET',
  'EASYSLIP_API_KEY'
];
for (const key of required) if (!process.env[key]) throw new Error(`Missing ${key} in .env`);

const BUCKET = 'screenshots';
function toSeconds(t) {
  if (!t) return null;
  const parts = String(t).trim().split(':').map(Number);
  if (parts.length < 2 || parts.length > 3 || parts.some(n => !Number.isFinite(n) || n < 0)) return null;
  return parts.reduce((acc, n) => acc * 60 + n, 0);
}

function hoursText(sec) {
  const v = Number(sec) / 3600;
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
}

function hoursText2(sec) {
  return (Number(sec) / 3600).toFixed(2);
}

function percentText(progress, target) {
  const t = Number(target);
  if (!t) return '0.00';
  return Math.min(100, (Number(progress) / t) * 100).toFixed(2);
}

function formatTarget(metric, value) {
  return metric === 'time_seconds'
    ? `${hoursText(value)} ชั่วโมง`
    : `${Number(value).toLocaleString()} Pearls`;
}

function formatProgress(metric, progress, target) {
  const pct = percentText(progress, target);
  return metric === 'time_seconds'
    ? `${hoursText2(progress)} / ${hoursText2(target)} ชม. (${pct}%)`
    : `${Number(progress).toLocaleString()} / ${Number(target).toLocaleString()} Pearls (${pct}%)`;
}


const supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false }
});
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY); // [PAY]

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent
  ],
  partials: [Partials.Channel, Partials.Message]
});

// รายการแพ็กเกจของร้าน Tamjai
const PACKAGES = {
  pkg_pearl_1k: { name: 'ฟาร์ม 1,000 Pearls', metric: 'summer_pearls', target: 1000, price: 50 },
  pkg_pearl_5k: { name: 'ฟาร์ม 5,000 Pearls', metric: 'summer_pearls', target: 5000, price: 230 },
  pkg_time_1d:  { name: 'เหมาฟาร์ม 1 วัน (24 ชม.)', metric: 'time_seconds', target: 86400, price: 69 },
  pkg_transfer: { name: 'เหมาฟาร์ม 1 วัน (24 ชม.)', metric: 'time_seconds', target: 86400, price: 69 }
};

// [SLIP] บัญชีรับเงินของร้าน (โอนตรงผ่านพร้อมเพย์/ธนาคาร)
const SHOP_BANK = {
  bankName: 'KBANK',
  accountNumber: '229-3-72570-8',
  accountName: 'นาย โชติพัฒน์ จึงเจริญกิจ'
};

// [SLIP] \u0e23\u0e39\u0e1b QR \u0e1e\u0e23\u0e49\u0e2d\u0e21\u0e40\u0e1e\u0e22\u0e4c\u0e23\u0e31\u0e1a\u0e40\u0e07\u0e34\u0e19\u0e02\u0e2d\u0e07\u0e23\u0e49\u0e32\u0e19 (\u0e27\u0e32\u0e07\u0e25\u0e34\u0e07\u0e01\u0e4c\u0e23\u0e39\u0e1b \u0e2b\u0e23\u0e37\u0e2d\u0e40\u0e2d\u0e32\u0e44\u0e1f\u0e25\u0e4c\u0e44\u0e27\u0e49\u0e43\u0e19 repo)
const SHOP_QR_URL = process.env.SHOP_QR_URL || '';

// [ROLE] รูปที่แสดงบนการ์ดต้อนรับ (วางลิงก์รูป หรือใช้ไฟล์ใน repo)
const WELCOME_BANNER_URL = process.env.WELCOME_BANNER_URL || '';

// [SHOP] รูปที่แสดงบนแผงร้าน (setup-shop)
const SHOP_BANNER_URL = process.env.SHOP_BANNER_URL || '';

// [ADM] รูปที่แสดงบนแผงติดต่อแอดมิน (setup-admticket)
const ADM_BANNER_URL = process.env.ADM_BANNER_URL || '';

// ทำความสะอาดลิงก์: ตัด < > และช่องว่างที่ติดมาจากการคัดลอกใน Discord
function cleanUrl(raw) {
  const v = String(raw || '').trim().replace(/^<+/, '').replace(/>+$/, '').trim();
  try {
    const u = new URL(v);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : '';
  } catch {
    return '';
  }
}

const WELCOME_BANNER = cleanUrl(WELCOME_BANNER_URL);
const SHOP_BANNER = cleanUrl(SHOP_BANNER_URL);
const ADM_BANNER = cleanUrl(ADM_BANNER_URL);
const SHOP_QR = cleanUrl(SHOP_QR_URL);
if (WELCOME_BANNER_URL && !WELCOME_BANNER) console.warn('WELCOME_BANNER_URL is not a valid URL - banner skipped');
if (SHOP_BANNER_URL && !SHOP_BANNER) console.warn('SHOP_BANNER_URL is not a valid URL - shop banner skipped');
if (ADM_BANNER_URL && !ADM_BANNER) console.warn('ADM_BANNER_URL is not a valid URL - adm banner skipped');
if (SHOP_QR_URL && !SHOP_QR) console.warn('SHOP_QR_URL is not a valid URL - QR skipped');

// [SLIP] \u0e0a\u0e48\u0e2d\u0e07\u0e17\u0e32\u0e07\u0e17\u0e23\u0e39\u0e21\u0e31\u0e19\u0e19\u0e35\u0e49 (\u0e2a\u0e33\u0e2b\u0e23\u0e31\u0e1a\u0e41\u0e2a\u0e14\u0e07\u0e02\u0e49\u0e2d\u0e21\u0e39\u0e25 \u2014 \u0e01\u0e32\u0e23\u0e15\u0e23\u0e27\u0e08\u0e2a\u0e25\u0e34\u0e1b\u0e43\u0e0a\u0e49 EasySlip \u0e01\u0e31\u0e1a\u0e2a\u0e25\u0e34\u0e1b\u0e18\u0e19\u0e32\u0e04\u0e32\u0e23)
const SHOP_TRUEMONEY = {
  label: 'TrueMoney Wallet',
  accountNumber: '081-039-4483',
  accountName: '\u0e19\u0e32\u0e22 \u0e42\u0e0a\u0e15\u0e34\u0e1e\u0e31\u0e12\u0e19\u0e4c \u0e08\u0e36\u0e07\u0e40\u0e08\u0e23\u0e34\u0e0d\u0e01\u0e34\u0e08'
};

// [ROLE] ยศลูกค้า + ปุ่มรับยศที่ห้องต้อนรับ
// ชื่อยศลูกค้า (ต้องตรงกับยศที่สร้างใน Discord) — ใส่สติกเกอร์ต่อท้ายได้ เช่น 'VERIFIED :star:'
const CUSTOMER_ROLE_NAME = 'VERIFIED';
const VERIFY_BUTTON_ID = 'verify_customer';

function buildVerifyPanel() {
  const embed = new EmbedBuilder()
    .setColor('#FFFFFF')
    .setTitle('\ud83c\udf7f \u0e22\u0e34\u0e19\u0e14\u0e35\u0e15\u0e49\u0e2d\u0e19\u0e23\u0e31\u0e1a\u0e2a\u0e39\u0e48 Tamjai')
    .setDescription(
      '\u0e01\u0e14\u0e1b\u0e38\u0e48\u0e21\u0e14\u0e49\u0e32\u0e19\u0e25\u0e48\u0e32\u0e07\u0e40\u0e1e\u0e37\u0e48\u0e2d\u0e40\u0e1b\u0e34\u0e14\u0e2a\u0e34\u0e17\u0e18\u0e34\u0e4c\u0e2a\u0e21\u0e32\u0e0a\u0e34\u0e01 \u0e41\u0e25\u0e49\u0e27\u0e2b\u0e49\u0e2d\u0e07\u0e2a\u0e31\u0e48\u0e07\u0e07\u0e32\u0e19\u0e08\u0e30\u0e1b\u0e23\u0e32\u0e01\u0e0f\u0e43\u0e2b\u0e49\u0e40\u0e2b\u0e47\u0e19\u0e17\u0e31\u0e19\u0e17\u0e35'
    )
    .setFooter({ text: 'Tamjai Shop \u2022 \u0e01\u0e14\u0e1b\u0e38\u0e48\u0e21\u0e40\u0e1e\u0e37\u0e48\u0e2d\u0e40\u0e23\u0e34\u0e48\u0e21\u0e43\u0e0a\u0e49\u0e07\u0e32\u0e19' });

  if (WELCOME_BANNER) embed.setImage(WELCOME_BANNER);

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(VERIFY_BUTTON_ID)
      .setLabel('\u0e22\u0e37\u0e19\u0e22\u0e31\u0e19\u0e15\u0e31\u0e27\u0e15\u0e19')
      .setStyle(ButtonStyle.Secondary)
      .setEmoji('\u2705')
  );

  return { embeds: [embed], components: [row] };
}

// [TICKET] ระบบตั๋ว: เปิดได้สูงสุด 50 ห้อง แอดมินเท่านั้นที่ปิดได้
const TICKET_OPEN_BUTTON_ID = 'ticket_open';
const TICKET_CLOSE_BUTTON_ID = 'ticket_close';
const TICKET_CATEGORY_NAME = '\ud83c\udf9f\ufe0f \u0e15\u0e31\u0e27';
// [TICKET] แอดมิน: ตั๋วสอบถาม เปิดในหมวด 'ติดต่อแอดมิน' รหัส adm-xxxx
const ADMIN_TICKET_CATEGORY_NAME = '\ud83d\udcd9 \u0e15\u0e34\u0e14\u0e15\u0e48\u0e2d\u0e41\u0e2d\u0e14\u0e21\u0e34\u0e19';
const ADMIN_TICKET_BUTTON_ID = 'admin_ticket_open';
const MAX_OPEN_TICKETS = 50;

function buildOpenTicketPanel() {
  const embed = new EmbedBuilder()
    .setColor('#FFFFFF')
    .setTitle('\ud83c\udf7f Tamjai Shop')
    .setDescription(
      '\u0e1a\u0e23\u0e34\u0e01\u0e32\u0e23\u0e1f\u0e32\u0e23\u0e4c\u0e21\u0e40\u0e01\u0e21\u0e14\u0e49\u0e27\u0e22\u0e23\u0e30\u0e1a\u0e1a Macro \u0e41\u0e17\u0e49 100%\n\n' +
      '\u0e01\u0e14\u0e1b\u0e38\u0e48\u0e21\u0e14\u0e49\u0e32\u0e19\u0e25\u0e48\u0e32\u0e07\u0e40\u0e1e\u0e37\u0e48\u0e2d\u0e40\u0e1b\u0e34\u0e14\u0e2b\u0e49\u0e2d\u0e07\u0e2a\u0e31\u0e48\u0e07\u0e07\u0e32\u0e19\u0e2a\u0e48\u0e27\u0e19\u0e15\u0e31\u0e27 \u0e41\u0e25\u0e49\u0e27\u0e40\u0e25\u0e37\u0e2d\u0e01\u0e41\u0e1e\u0e47\u0e01\u0e40\u0e01\u0e08\u0e14\u0e49\u0e32\u0e19\u0e43\u0e19\u0e44\u0e14\u0e49\u0e40\u0e25\u0e22'
    )
    .setFooter({ text: 'Tamjai Shop' });

  if (SHOP_BANNER) embed.setImage(SHOP_BANNER);

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(TICKET_OPEN_BUTTON_ID)
      .setLabel('\u0e40\u0e1b\u0e34\u0e14\u0e15\u0e31\u0e4b\u0e27')
      .setStyle(ButtonStyle.Secondary)
      .setEmoji('\ud83c\udf9f\ufe0f')
  );
  return { embeds: [embed], components: [row] };
}

function buildAdminTicketPanel() {
  const embed = new EmbedBuilder()
    .setColor('#FFFFFF')
    .setTitle('\ud83d\udcd9 \u0e15\u0e34\u0e14\u0e15\u0e48\u0e2d\u0e41\u0e14\u0e21\u0e34\u0e19')
    .setDescription(
      '\u0e2a\u0e2d\u0e1a\u0e16\u0e32\u0e21\u0e02\u0e49\u0e2d\u0e21\u0e39\u0e25 \u0e2b\u0e23\u0e37\u0e2d\u0e41\u0e08\u0e49\u0e07\u0e1b\u0e31\u0e0d\u0e2b\u0e32\u0e01\u0e32\u0e23\u0e43\u0e0a\u0e49\u0e07\u0e32\u0e19\n\n' +
      '\u0e01\u0e14\u0e1b\u0e38\u0e48\u0e21\u0e14\u0e49\u0e32\u0e19\u0e25\u0e48\u0e32\u0e07\u0e40\u0e1e\u0e37\u0e48\u0e2d\u0e40\u0e1b\u0e34\u0e14\u0e2b\u0e49\u0e2d\u0e07\u0e2a\u0e2d\u0e1a\u0e16\u0e32\u0e21\u0e2a\u0e48\u0e27\u0e19\u0e15\u0e31\u0e27'
    )
    .setFooter({ text: 'Tamjai Shop' });

  if (ADM_BANNER) embed.setImage(ADM_BANNER);

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(ADMIN_TICKET_BUTTON_ID)
      .setLabel('\u0e15\u0e34\u0e14\u0e15\u0e48\u0e2d\u0e41\u0e14\u0e21\u0e34\u0e19')
      .setStyle(ButtonStyle.Secondary)
      .setEmoji('\ud83d\udcd9')
  );
  return { embeds: [embed], components: [row] };
}

function buildCloseRow() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(TICKET_CLOSE_BUTTON_ID)
      .setLabel('\u0e1b\u0e34\u0e14\u0e15\u0e31\u0e4b\u0e27 (\u0e41\u0e2d\u0e14\u0e21\u0e34\u0e19)')
      .setStyle(ButtonStyle.Secondary)
      .setEmoji('\ud83d\udd12')
  );
}

function buildCredentialsPrompt(orderCode) {
  const embed = new EmbedBuilder()
    .setColor('#FFFFFF')
    .setTitle('\ud83d\udd10 \u0e01\u0e23\u0e2d\u0e01\u0e02\u0e49\u0e2d\u0e21\u0e39\u0e25\u0e1a\u0e31\u0e0d\u0e0a\u0e35\u0e40\u0e01\u0e21')
    .setDescription(
      '\u0e01\u0e14\u0e1b\u0e38\u0e48\u0e21\u0e14\u0e49\u0e32\u0e19\u0e25\u0e48\u0e32\u0e07\u0e40\u0e1e\u0e37\u0e48\u0e2d\u0e01\u0e23\u0e2d\u0e01 **USERNAME** \u0e41\u0e25\u0e30 **PASSWORD**\n' +
      '\u0e02\u0e49\u0e2d\u0e21\u0e39\u0e25\u0e08\u0e30\u0e16\u0e39\u0e01\u0e2a\u0e48\u0e07\u0e41\u0e1a\u0e1a\u0e2a\u0e48\u0e27\u0e19\u0e15\u0e31\u0e27 \u0e44\u0e21\u0e48\u0e1b\u0e23\u0e30\u0e01\u0e0f\u0e43\u0e19\u0e2b\u0e49\u0e2d\u0e07'
    )
    .setFooter({ text: `\u0e2d\u0e2d\u0e40\u0e14\u0e2d\u0e23\u0e4c ${orderCode}` });

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`open_creds_${orderCode}`)
      .setLabel('\u0e01\u0e23\u0e2d\u0e01 USERNAME / PASSWORD')
      .setStyle(ButtonStyle.Secondary)
      .setEmoji('\ud83d\udd10')
  );
  return { embeds: [embed], components: [row] };
}

// \u0e1b\u0e38\u0e48\u0e21\u0e41\u0e2d\u0e14\u0e21\u0e34\u0e19 \u2014 \u0e2a\u0e48\u0e07\u0e2b\u0e25\u0e31\u0e07\u0e25\u0e39\u0e01\u0e04\u0e49\u0e32\u0e01\u0e23\u0e2d\u0e01\u0e02\u0e49\u0e2d\u0e21\u0e39\u0e25\u0e40\u0e23\u0e35\u0e22\u0e1a\u0e23\u0e49\u0e2d\u0e22
function buildAdminReviewPanel(orderCode) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`order_confirm_${orderCode}`)
      .setLabel('\u0e22\u0e37\u0e19\u0e22\u0e31\u0e19')
      .setStyle(ButtonStyle.Secondary)
      .setEmoji('\u2705'),
    new ButtonBuilder()
      .setCustomId(`order_problem_${orderCode}`)
      .setLabel('\u0e02\u0e49\u0e2d\u0e1c\u0e34\u0e14\u0e1e\u0e25\u0e32\u0e14')
      .setStyle(ButtonStyle.Secondary)
      .setEmoji('\u26a0\ufe0f')
  );
}

// \u0e01\u0e32\u0e23\u0e4c\u0e14\u0e2b\u0e25\u0e31\u0e07\u0e01\u0e14\u0e22\u0e37\u0e19\u0e22\u0e31\u0e19 \u2014 \u0e1e\u0e23\u0e49\u0e2d\u0e21\u0e1b\u0e38\u0e48\u0e21\u0e40\u0e0a\u0e47\u0e04\u0e07\u0e32\u0e19
function buildStartedPanel(orderCode, pkgName) {
  const embed = new EmbedBuilder()
    .setColor('#FFFFFF')
    .setTitle('\u2705 \u0e01\u0e33\u0e25\u0e31\u0e07\u0e40\u0e23\u0e34\u0e48\u0e21\u0e07\u0e32\u0e19')
    .setDescription(`\u0e2d\u0e2d\u0e40\u0e14\u0e2d\u0e23\u0e4c **${orderCode}** \u2014 ${pkgName}\n\u0e15\u0e34\u0e14\u0e15\u0e32\u0e21\u0e04\u0e27\u0e32\u0e21\u0e04\u0e37\u0e1a\u0e2b\u0e19\u0e49\u0e32\u0e44\u0e14\u0e49\u0e17\u0e35\u0e48\u0e41\u0e14\u0e0a\u0e1a\u0e2d\u0e23\u0e4c\u0e14`)
    .setFooter({ text: 'Tamjai Shop' });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setLabel('\u0e40\u0e0a\u0e47\u0e04\u0e07\u0e32\u0e19')
      .setStyle(ButtonStyle.Link)
      .setURL('https://tamjai-dashboard.vercel.app/')
  );
  return { embeds: [embed], components: [row] };
}

function buildPackageMenu() {
  const options = Object.entries(PACKAGES)
    .filter(([key]) => key !== 'pkg_transfer')
    .map(([key, pkg]) => ({
      label: pkg.name,
      description: `${pkg.price} \u0e1a\u0e32\u0e17`,
      value: key
    }));
  options.push({
    label: '\u0e42\u0e2d\u0e19\u0e15\u0e23\u0e07\u0e1e\u0e23\u0e49\u0e2d\u0e21\u0e40\u0e1e\u0e22\u0e4c (\u0e41\u0e19\u0e1a\u0e2a\u0e25\u0e34\u0e1b)',
    description: '\u0e42\u0e19\u0e40\u0e02\u0e49\u0e32\u0e1a\u0e31\u0e0d\u0e0a\u0e35\u0e23\u0e49\u0e32\u0e19 \u0e41\u0e25\u0e49\u0e27\u0e2a\u0e48\u0e07\u0e23\u0e39\u0e1b\u0e2a\u0e25\u0e34\u0e1b',
    value: 'pkg_transfer'
  });
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId('select_tamjai_package')
      .setPlaceholder('\ud83c\udfaf \u0e40\u0e25\u0e37\u0e2d\u0e01\u0e41\u0e1e\u0e47\u0e01\u0e40\u0e01\u0e08\u0e17\u0e35\u0e48\u0e15\u0e49\u0e2d\u0e07\u0e01\u0e32\u0e23...')
      .addOptions(options)
  );
}

function buildPaymentCard(orderCode, pkg) {
  const target = pkg.price;
  const embed = new EmbedBuilder()
    .setColor('#FFFFFF')
    .setTitle(`\ud83e\uddfe \u0e2d\u0e2d\u0e40\u0e14\u0e2d\u0e23\u0e4c ${orderCode}`)
    .addFields(
      { name: '\ud83d\udce6 \u0e41\u0e1e\u0e47\u0e01\u0e40\u0e01\u0e08', value: pkg.name, inline: true },
      { name: '\ud83c\udfaf \u0e40\u0e1b\u0e49\u0e32\u0e2b\u0e21\u0e32\u0e22', value: formatTarget(pkg.metric, pkg.target), inline: true },
      { name: '\ud83d\udcb0 \u0e22\u0e2d\u0e14\u0e0a\u0e33\u0e23\u0e30', value: `${target} \u0e1a\u0e32\u0e17`, inline: true },
      {
        name: '\ud83c\udfe6 \u0e42\u0e19\u0e40\u0e02\u0e49\u0e32\u0e18\u0e19\u0e32\u0e04\u0e32\u0e23',
        value: `${SHOP_BANK.bankName} ( ${SHOP_BANK.accountNumber} )\n${SHOP_BANK.accountName}`,
        inline: false
      },
      {
        name: '\ud83d\udcf1 \u0e42\u0e19\u0e40\u0e02\u0e49\u0e32 TrueMoney',
        value: `TrueMoney ( ${SHOP_TRUEMONEY.accountNumber} )\n${SHOP_TRUEMONEY.accountName}`,
        inline: false
      },
      {
        name: '\ud83d\udccc \u0e27\u0e34\u0e18\u0e35\u0e0a\u0e33\u0e23\u0e30\u0e40\u0e07\u0e34\u0e19',
        value: '1. \u0e2a\u0e41\u0e01\u0e19 QR \u0e14\u0e49\u0e32\u0e19\u0e25\u0e48\u0e32\u0e07\u0e14\u0e49\u0e27\u0e22\u0e41\u0e2d\u0e1b\u0e18\u0e19\u0e32\u0e04\u0e32\u0e23\n2. \u0e42\u0e2d\u0e19\u0e08\u0e33\u0e19\u0e27\u0e19\u0e40\u0e17\u0e48\u0e32\u0e22\u0e2d\u0e14\u0e14\u0e49\u0e32\u0e19\u0e1a\u0e19\n3. \u0e41\u0e19\u0e1a\u0e23\u0e39\u0e1b\u0e2a\u0e25\u0e34\u0e1b\u0e43\u0e19\u0e2b\u0e49\u0e2d\u0e07\u0e19\u0e35\u0e49\u0e44\u0e14\u0e49\u0e40\u0e25\u0e22',
        inline: false
      }
    )
    .setFooter({ text: 'Tamjai Shop \u2022 \u0e23\u0e2d\u0e15\u0e23\u0e27\u0e08\u0e2a\u0e25\u0e34\u0e1b\u0e2d\u0e31\u0e15\u0e42\u0e19\u0e21\u0e31\u0e15\u0e34' });

  const out = { embeds: [embed] };
  if (SHOP_QR_URL) out.files = [new AttachmentBuilder(SHOP_QR_URL, { name: 'promptpay-qr.png' })];
  if (SHOP_QR_URL) embed.setImage('attachment://promptpay-qr.png');
  return out;
}

async function getTicketCategoryByName(guild, name) {
  let parent = guild.channels.cache.find(
    c => c.type === ChannelType.GuildCategory && c.name === name
  );
  if (!parent) {
    parent = await guild.channels.create({ name, type: ChannelType.GuildCategory });
    // ตั้งสิทธิ์แบบไม่รอผลลัพธ์ เพื่อไม่ให้คำสั่งค้าง
    parent.permissionOverwrites.edit(guild.roles.everyone.id, { ViewChannel: false }).catch(() => {});
    parent.permissionOverwrites.edit(client.user.id, {
      ViewChannel: true, SendMessages: true, ManageChannels: true
    }).catch(() => {});
  }
  return parent;
}

async function getTicketCategory(guild) {
  return getTicketCategoryByName(guild, TICKET_CATEGORY_NAME);
}

async function countOpenTickets(guild) {
  const parent = await getTicketCategory(guild);
  return guild.channels.cache.filter(
    c => c.type === ChannelType.GuildText && c.parentId === parent.id && c.name.startsWith('tj-')
  ).size;
}

// [SLIP] ตรวจสลิปโอนเงินอัตโนมัติกับ EasySlip API v2
async function verifySlip(buffer, fileName, expectedAmount, remark) {
  const form = new FormData();
  form.append('image', new Blob([buffer]), fileName || 'slip.jpg');
  form.append('matchAmount', String(expectedAmount));
  form.append('matchAccount', 'true');
  form.append('checkDuplicate', 'true');
  form.append('remark', remark);

  const res = await fetch('https://api.easyslip.com/v2/verify/bank', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.EASYSLIP_API_KEY}` },
    body: form
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}

// [SLIP] ยืนยันสลิปของออเดอร์ แล้วปลดเป็น active
async function settleTransferOrder(order, message) {
  const pkg = Object.values(PACKAGES).find(p => p.name === order.package_name);
  if (!pkg) return message.reply('❌ ไม่พบแพ็กเกจของออเดอร์นี้');

  const attachment = message.attachments.find(a => (a.contentType || '').startsWith('image/'));
  if (!attachment) return;

  const imgRes = await fetch(attachment.url);
  if (!imgRes.ok) return message.reply('❌ ดาวน์โหลดรูปสลิปไม่สำเร็จ กรุณาส่งใหม่อีกครั้ง');
  const buffer = Buffer.from(await imgRes.arrayBuffer());

  const { status, json } = await verifySlip(buffer, attachment.name, pkg.price, `Order ${order.order_code}`);

  if (!json?.success) {
    console.error('❌ EasySlip error:', status, JSON.stringify(json?.error || json));
    if (status === 401 || status === 403) {
      return message.reply('⚠️ ระบบตรวจสลิปมีปัญหาเรื่องคีย์ API กรุณาแจ้งแอดมิน');
    }
    return message.reply('❌ ตรวจสลิปไม่ผ่าน กรุณาส่งรูปสลิปที่เห็น QR Code ชัดเจนอีกครั้ง');
  }

  const d = json.data;
  if (d.isDuplicate) return message.reply('⚠️ สลิปนี้เคยถูกใช้ยืนยันแล้ว กรุณาติดต่อแอดมิน');
  if (!d.matchedAccount) return message.reply('❌ สลิปนี้ไม่ได้โอนเข้าบัญชีของร้าน กรุณาตรวจสอบอีกครั้ง');
  if (d.isAmountMatched === false) {
    return message.reply(`❌ ยอดในสลิปไม่ตรงกับออเดอร์ (ต้องชำระ ${pkg.price} บาท)`);
  }

  const paidAt = d.rawSlip?.date ? new Date(d.rawSlip.date) : null;
  if (paidAt && order.created_at && paidAt.getTime() < new Date(order.created_at).getTime() - 10 * 60 * 1000) {
    return message.reply('❌ สลิปนี้เก่ากว่าออเดอร์ของคุณ กรุณาส่งสลิปของออเดอร์นี้');
  }

  const transRef = d.rawSlip?.transRef;
  if (!transRef) return message.reply('❌ อ่านเลขอ้างอิงธุรกรรมจากสลิปไม่ได้ กรุณาติดต่อแอดมิน');

  const { data: updated, error } = await supabase.from('orders').update({
    status: 'active',
    payment_method: 'transfer',
    slip_trans_ref: transRef,
    slip_verified_at: new Date().toISOString(),
    paid_at: new Date().toISOString()
  }).eq('id', order.id).eq('status', 'pending_payment').select('id, order_code');

  if (error) {
    if (String(error.message).includes('duplicate')) {
      return message.reply('⚠️ สลิปนี้ถูกใช้ยืนยันออเดอร์อื่นไปแล้ว กรุณาติดต่อแอดมิน');
    }
    console.error('❌ Order update error:', error.message);
    return message.reply('❌ ยืนยันออเดอร์ไม่สำเร็จ กรุณาติดต่อแอดมิน');
  }
  if (!updated?.length) return message.reply('ℹ️ ออเดอร์นี้ได้รับการยืนยันไปแล้ว');

  console.log(`💰 Slip verified: ${order.order_code} (${d.amountInSlip} THB, ref ${transRef})`);

  // [INFO] ขอ ID / PASSWORD จากลูกค้าผ่านฟอร์ม Modal
  await message.channel.send(buildCredentialsPrompt(order.order_code)).catch(() => {});
  return;
  await message.reply({
    content: `✅ ได้รับยอด **${d.amountInSlip} บาท** แล้ว ออเดอร์ **${order.order_code}** พร้อมเริ่มงาน`,
    allowed_mentions: { parse: [] }
  });
  // ไม่มีห้องงานแยก: แจ้งสถานะในห้องตั๋วนี้เลย
  const done = new EmbedBuilder()
    .setColor('#FFFFFF')
    .setTitle('\ud83d\udccb \u0e23\u0e31\u0e1a\u0e0a\u0e33\u0e23\u0e30\u0e41\u0e25\u0e49\u0e27')
    .setDescription(
      `\u0e2d\u0e2d\u0e40\u0e14\u0e2d\u0e23\u0e4c **${order.order_code}** \u0e40\u0e23\u0e34\u0e48\u0e21\u0e07\u0e32\u0e19\u0e41\u0e25\u0e49\u0e27\n` +
      '\u0e02\u0e31\u0e49\u0e19\u0e15\u0e2d\u0e14\u0e44\u0e1b: \u0e01\u0e23\u0e2d\u0e01 ID / PASSWORD \u0e14\u0e49\u0e32\u0e19\u0e25\u0e48\u0e32\u0e07\u0e40\u0e1e\u0e37\u0e48\u0e2d\u0e43\u0e2b\u0e49\u0e40\u0e23\u0e34\u0e48\u0e21\u0e1f\u0e32\u0e23\u0e4c\u0e21'
    )
    .setFooter({ text: 'Tamjai Shop' });
  await message.channel.send({ embeds: [done] }).catch(() => {});
}

// --- ฟังก์ชันเดิมของ Tamjai ---
async function persistScreenshot(url, ownerId, messageId) {
  if (!url) return null;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`download failed (${res.status})`);
    const contentType = res.headers.get('content-type') || 'image/png';
    const ext = contentType.includes('jpeg') ? 'jpg' : contentType.includes('webp') ? 'webp' : 'png';
    const buffer = Buffer.from(await res.arrayBuffer());
    const path = `${ownerId}/${messageId}.${ext}`;
    const { error } = await supabase.storage.from(BUCKET).upload(path, buffer, {
      contentType,
      upsert: true
    });
    if (error) throw error;
    return supabase.storage.from(BUCKET).getPublicUrl(path).data.publicUrl;
  } catch (error) {
    console.error('Screenshot upload failed, using Discord URL:', error.message);
    return url;
  }
}

async function updateOrderProgress(worker, report) {
  if (!['victory', 'defeat'].includes(report.result) || report.pearls_session == null) return;
  const { data: orders, error } = await supabase.from('orders')
    .select('id, target, progress, last_session_value')
    .eq('worker_id', worker.id).eq('status', 'active').eq('metric', 'summer_pearls')

    .order('created_at', { ascending: true });
  if (error || !orders?.length) return;

  const current = report.pearls_session;
  const last = orders[0].last_session_value;
  let remaining = last == null ? 0 : current >= last ? current - last : current;

  for (const o of orders) {
    const room = Number(o.target) - Number(o.progress);
    const add = Math.min(room, remaining);
    const progress = Number(o.progress) + add;
    remaining -= add;
    const done = progress >= Number(o.target);
    await supabase.from('orders').update({
      progress,
      last_session_value: current,
      ...(done ? { status: 'completed', completed_at: new Date().toISOString() } : {})
    }).eq('id', o.id);
    if (remaining <= 0) break;
  }
  console.log(`Order progress updated (+${current - (last ?? current)})`);
}
  // ออเดอร์แบบเหมาวัน: บวก Total Time ของรอบที่ชนะ (นับหลังออเดอร์เป็น active เท่านั้น)
async function updateTimeProgress(worker, report) {
  if (report.result !== 'victory') return;
  const seconds = toSeconds(report.completion_time);
  if (!seconds) return;

  const { data: orders, error } = await supabase.from('orders')
    .select('id, target, progress')
    .eq('worker_id', worker.id).eq('status', 'active').eq('metric', 'time_seconds')
    .order('created_at', { ascending: true });
  if (error || !orders?.length) return;

  let remaining = seconds;
  for (const o of orders) {
    const add = Math.min(Number(o.target) - Number(o.progress), remaining);
    const progress = Number(o.progress) + add;
    remaining -= add;
    const done = progress >= Number(o.target);
    await supabase.from('orders').update({
      progress,
      ...(done ? { status: 'completed', completed_at: new Date().toISOString() } : {})
    }).eq('id', o.id);
    if (remaining <= 0) break;
  }
  console.log(`Time progress +${seconds}s`);
}

// --- ฟังก์ชันสร้างแผงควบคุมในห้องงาน ---
function createControlPanel(orderCode, pkgName, targetText) {
  const embed = new EmbedBuilder()
    .setColor('#FFFFFF')
    .setTitle(`🎮 ออเดอร์ [${orderCode}] - กำลังดำเนินการ`)
    .setDescription('ระบบฟาร์ม Macro กำลังดำเนินการ (ปลอดภัย 100% ไร้สคริปต์)')
    .addFields(
      { name: '📦 แพ็กเกจ', value: pkgName, inline: true },
      { name: '🎯 เป้าหมาย', value: targetText, inline: true },
      { name: '📊 สถานะ', value: '🟢 ฟาร์มปกติ (Active)', inline: true },
      { name: '⏸️ สิทธิ์การพัก', value: 'โควตาพักได้ 3 ครั้ง (ไม่เกิน 24 ชม.)', inline: false }
    )
    .setFooter({ text: 'Tamjai Shop • Macro Auto-Farming' });

  const buttons = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`order_pause_${orderCode}`)
      .setLabel('พักฟาร์ม')
      .setStyle(ButtonStyle.Secondary)
      .setEmoji('⏸️'),
    new ButtonBuilder()
      .setCustomId(`order_screen_${orderCode}`)
      .setLabel('ดูจอเกม')
      .setStyle(ButtonStyle.Secondary)
      .setEmoji('📸'),
    new ButtonBuilder()
      .setLabel('เช็กงานบนเว็บ')
      .setStyle(ButtonStyle.Link)
      .setURL('https://tamjai-dashboard.vercel.app')
      .setEmoji('🌐')
  );

  return { embeds: [embed], components: [buttons] };
}

// --- Express: health + [PAY] ตัวรับแจ้งยอดจาก Stripe ---
const app = express();
app.get('/health', (_req, res) => res.json({ ok: true }));

// [PAY] ต้องใช้ raw body เพื่อตรวจลายเซ็นของ Stripe
app.post('/stripe/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  let event;
  try {
    event = stripe.webhooks.constructEvent(
      req.body,
      req.headers['stripe-signature'],
      process.env.STRIPE_WEBHOOK_SECRET
    );
  } catch {
    return res.status(400).send('bad signature');
  }

  try {
    if (event.type === 'payment_intent.succeeded') {
      const pi = event.data.object;
      const code = pi.metadata?.order_code;

      if (code) {
        const { data: order } = await supabase.from('orders')
          .select('id, order_code, channel_id, package_name, target, metric')
          .eq('order_code', code).maybeSingle();
        const pkg = Object.values(PACKAGES).find(p => p.name === order?.package_name);

        if (order && pkg && pi.currency === 'thb' && pi.amount === pkg.price * 100) {
          // เปลี่ยนได้ครั้งเดียว: ถ้า Stripe แจ้งซ้ำ จะไม่ถูกอัปเดตอีก
          const { data: updated } = await supabase.from('orders')
            .update({
              status: 'active',
              stripe_payment_intent_id: pi.id,
              paid_at: new Date().toISOString()
            })
            .eq('id', order.id)
            .eq('status', 'pending_payment')
            .select('id');

          if (updated?.length) {
            console.log(`💰 Paid: ${order.order_code}`);
            const ch = await client.channels.fetch(order.channel_id).catch(() => null);
                        if (ch) {
              // เอารูป QR เดิมออก เหลือข้อความยอดไว้
              const recent = await ch.messages.fetch({ limit: 20 }).catch(() => null);
              const qrMsg = recent?.find(m =>
                m.author.id === client.user.id &&
                m.attachments.some(a => a.name === `${order.order_code}.png`)
              );
              if (qrMsg) {
                await qrMsg.edit({ content: `${qrMsg.content}\n✅ ชำระแล้ว`, attachments: [] })
                  .catch(e => console.error('QR cleanup failed:', e.message));
              }

              const panel = createControlPanel(order.order_code, order.package_name, formatTarget(order.metric, order.target));
              await ch.send({
                content: `✅ รับชำระแล้ว ${pkg.price} บาท เริ่มงานได้เลย`,
                embeds: panel.embeds,
                components: panel.components
              });
            }
          }
        } else {
          console.error('Stripe webhook: order/amount mismatch', code, pi.amount);
        }
      }
    }
    res.json({ received: true });
  } catch (e) {
    console.error('Stripe webhook error:', e.message);
    res.status(500).send('error'); // ให้ Stripe ลองส่งใหม่
  }
});

app.listen(Number(process.env.PORT || 3001), () => console.log('Health server ready'));

// --- [SETUP] สร้างโครงเซิร์ฟเวอร์ร้าน (รันซ้ำได้ ไม่สร้างห้องซ้ำ) ---
const SERVER_LAYOUT = [
  {
    category: '\ud83d\udd12 \u0e02\u0e49\u0e2d\u0e21\u0e39\u0e25\u0e23\u0e49\u0e32\u0e19',
    channels: [
      { name: '\u0e2a\u0e16\u0e32\u0e19\u0e30\u0e23\u0e49\u0e32\u0e19', locked: true, emoji: '\ud83d\udfe2' },
      { name: '\u0e2a\u0e21\u0e32\u0e0a\u0e34\u0e01', locked: true, emoji: '\ud83d\udc65' },
      { name: '\u0e01\u0e33\u0e25\u0e31\u0e07\u0e1f\u0e32\u0e23\u0e4c\u0e21', locked: true, emoji: '\ud83d\udcbb' },
      { name: '\u0e07\u0e32\u0e19\u0e40\u0e2a\u0e23\u0e47\u0e08\u0e41\u0e25\u0e49\u0e27', locked: true, emoji: '\ud83c\udf96\ufe0f' },
      { name: '\u0e40\u0e1b\u0e34\u0e14\u0e23\u0e49\u0e32\u0e19\u0e21\u0e32\u0e41\u0e25\u0e49\u0e27', locked: true, emoji: '\ud83d\uddd3\ufe0f' }
    ]
  },
  {
    category: '\ud83d\udce3 \u0e02\u0e49\u0e2d\u0e21\u0e39\u0e25\u0e23\u0e49\u0e32\u0e19',
    channels: [
      { name: '\u0e22\u0e34\u0e19\u0e14\u0e35\u0e15\u0e49\u0e2d\u0e19\u0e23\u0e31\u0e1a', emoji: '\ud83c\udf89' },
      { name: '\u0e1b\u0e23\u0e30\u0e01\u0e32\u0e28', locked: true, emoji: '\ud83d\udce3' },
      { name: '\u0e01\u0e0e\u0e40\u0e0b\u0e34\u0e23\u0e4c\u0e1f\u0e40\u0e27\u0e2d\u0e23\u0e4c', locked: true, emoji: '\u2705' },
      { name: '\u0e41\u0e19\u0e30\u0e19\u0e33\u0e40\u0e1e\u0e37\u0e48\u0e2d\u0e19', locked: true, emoji: '\ud83c\udf81' },
      { name: '\u0e41\u0e08\u0e49\u0e07\u0e25\u0e07\u0e07\u0e32\u0e19', locked: true, emoji: '\ud83d\udd14' },
      { name: '\u0e41\u0e08\u0e49\u0e07\u0e1b\u0e34\u0e14\u0e07\u0e32\u0e19', locked: true, emoji: '\ud83d\udd14' },
      { name: '\u0e23\u0e35\u0e27\u0e34\u0e08\u0e32\u0e01\u0e25\u0e39\u0e01\u0e04\u0e49\u0e32\u0e08\u0e23\u0e34\u0e07', emoji: '\u2b50' },
      { name: '\u0e23\u0e27\u0e21\u0e25\u0e34\u0e07\u0e01\u0e4c', locked: true, emoji: '\ud83c\udf10' }
    ]
  },
  {
    category: '\ud83c\udfea \u0e23\u0e30\u0e1a\u0e1a\u0e23\u0e49\u0e32\u0e19',
    channels: [
      { name: '\u0e22\u0e37\u0e19\u0e22\u0e31\u0e19\u0e15\u0e31\u0e27\u0e15\u0e19', emoji: '\u2705' },
      { name: '\u0e08\u0e49\u0e32\u0e07\u0e07\u0e32\u0e19', emoji: '\ud83d\udc8e' },
      { name: '\u0e15\u0e34\u0e14\u0e15\u0e48\u0e2d\u0e41\u0e2d\u0e14\u0e21\u0e34\u0e19', emoji: '\ud83d\udcd9' }
    ]
  },
  {
    category: '\ud83d\udcac \u0e41\u0e0a\u0e17 & \u0e1e\u0e39\u0e14\u0e04\u0e38\u0e22',
    channels: [
      { name: '\u0e2b\u0e49\u0e2d\u0e07\u0e41\u0e0a\u0e17', emoji: '\ud83d\udcac' }
    ]
  }
];

async function setupServer(guild) {
  const created = [];
  const role = guild.roles.cache.find(r => r.name === CUSTOMER_ROLE_NAME || r.name.startsWith(CUSTOMER_ROLE_NAME));

  if (!role) throw new Error('ไม่พบยศ VERIFIED');
  const perms = { ViewChannel: true, SendMessages: true, ReadMessageHistory: true };
  const apply = async channel => {
    await channel.permissionOverwrites.edit(client.user.id, perms);
    await channel.permissionOverwrites.edit(role.id, perms);
    await channel.permissionOverwrites.edit(guild.roles.everyone.id, { ViewChannel: false });
  };

  for (const group of SERVER_LAYOUT) {
    let parent = guild.channels.cache.find(
      c => c.type === ChannelType.GuildCategory && c.name === group.category
    );
    if (!parent) {
      parent = await guild.channels.create({
        name: group.category,
        type: ChannelType.GuildCategory,
        permissionOverwrites: [
          { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
          ...[client.user.id, role.id].map(id => ({ id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] }))
        ]
      });
      created.push(`category ${group.category}`);
    }
    await apply(parent);
    for (const item of group.channels) {
      const name = typeof item === 'string' ? item : item.name;
      if (name === 'ยินดีต้อนรับ' || name === 'ยืนยันตัวตน') {
        const onboarding = guild.channels.cache.find(c => c.type === ChannelType.GuildText && c.parentId === parent.id && c.name === name);
        if (!onboarding) {
          await guild.channels.create({ name, type: ChannelType.GuildText, parent: parent.id });
          created.push(`#${name}`);
        }
        continue;
      }
      let channel = guild.channels.cache.find(c => c.type === ChannelType.GuildText && c.parentId === parent.id && c.name.endsWith(name));
      if (!channel) {
        channel = await guild.channels.create({ name, type: ChannelType.GuildText, parent: parent.id });
        created.push(`#${name}`);
      }
      await apply(channel);
    }
  }

  console.log(`Server structure ready (${created.length} created)`);
  return created.length ? created : ['อัปเดตสิทธิ์ห้องเดิมแล้ว'];
}

// [SETUP] ลบห้องและหมวดหมู่ทั้งหมดที่บอทสร้าง (Server-Layout + หมวดตั๋ว + ห้อง tj-)
// [SETUP] ลบห้องตั๋วทั้งหมด (tj-xxxx)
async function deleteAllTickets(guild) {
  const removed = [];
  const tickets = guild.channels.cache.filter(
    c => c.type === ChannelType.GuildText && c.name.startsWith('tj-')
  );
  for (const ch of tickets.values()) {
    try {
      await ch.delete();
      removed.push(ch.name);
    } catch (e) {
      console.error(`Delete ${ch.name} failed:`, e.message);
    }
  }
  console.log(`Ticket cleanup done (${removed.length} removed)`);
  return removed;
}

// [SETUP] ล้างเซิร์ฟเวอร์: ลบทุกห้องและหมวดหมู่ ยกเว้นห้องตั๋ว (tj-xxxx)
async function deleteServer(guild) {
  const removed = [];
  const kept = [];

  // หมวดหมู่ที่ต้องเก็บไว้เพราะมีห้องตั๋วอยู่ข้างใน
  const protectedCats = new Set([TICKET_CATEGORY_NAME]);

  const targets = guild.channels.cache.filter(c => {
    // ห้องตั๋ว = เก็บไว้เสมอ
    if (c.type === ChannelType.GuildText && c.name.startsWith('tj-')) {
      kept.push(c.name);
      return false;
    }
    // หมวดหมู่ของตั๋ว = เก็บไว้
    if (c.type === ChannelType.GuildCategory && protectedCats.has(c.name)) {
      kept.push(c.name);
      return false;
    }
    // ห้องอื่น ๆ ทั้งหมดที่ลบได้ -> ลบ
    if (c.type === ChannelType.GuildText || c.type === ChannelType.GuildCategory) {
      return true;
    }
    return false;
  });

  // ลบห้องก่อน แล้วค่อยลบหมวดหมู่ (ถ้าไม่มีห้องข้างในแล้ว)
  const sorted = [...targets.values()].sort((a, b) => {
    const rank = c => (c.type === ChannelType.GuildText ? 0 : 1);
    return rank(a) - rank(b);
  });

  for (const ch of sorted) {
    try {
      await ch.delete();
      removed.push(ch.name);
    } catch (e) {
      console.error(`Delete ${ch.name} failed:`, e.message);
    }
  }

  console.log(`Server cleanup done (${removed.length} removed, ${kept.length} kept)`);
  return { removed, kept };
}

// --- ลงทะเบียนคำสั่งแบบเคลียร์ของเก่า ให้เหลืออันเดียว ---
async function registerSlashCommands() {
  try {
    const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_BOT_TOKEN);
    const guildId = process.env.DISCORD_GUILD_ID;

    await rest.put(Routes.applicationCommands(client.user.id), { body: [] });

    if (guildId) {
      await rest.put(
        Routes.applicationGuildCommands(client.user.id, guildId),
        {
          body: [
            {
              name: 'setup-server',
              description: 'สร้างโครงเซิร์ฟเวอร์ร้าน Tamjai'
            },
            {
              name: 'setup-welcome',
              description: '\u0e2a\u0e23\u0e49\u0e32\u0e07\u0e2b\u0e49\u0e2d\u0e07\u0e15\u0e49\u0e2d\u0e19\u0e23\u0e31\u0e1a\u0e1e\u0e23\u0e49\u0e2d\u0e21\u0e1b\u0e38\u0e48\u0e21\u0e23\u0e31\u0e1a\u0e22\u0e28\u0e25\u0e39\u0e01\u0e04\u0e49\u0e32'
            },
            {
              name: 'setup-shop',
              description: 'สร้างแผงหน้าร้าน Tamjai สำหรับจ้างงาน'
            },
            {
              name: 'setup-delete',
              description: 'ลบห้องและหมวดหมู่ทั้งหมดที่บอทสร้าง (ใช้ด้วยความระมัดระวัง)'
            },
            {
              name: 'setup-dticket',
              description: 'ลบห้องตั๋วทั้งหมด (tj-xxxx)'
            },
            {
              name: 'setup-admticket',
              description: '\u0e2a\u0e23\u0e49\u0e32\u0e07\u0e41\u0e1c\u0e07\u0e15\u0e34\u0e14\u0e15\u0e48\u0e2d\u0e41\u0e2d\u0e14\u0e21\u0e34\u0e19 (\u0e1b\u0e38\u0e48\u0e21\u0e40\u0e1b\u0e34\u0e14\u0e15\u0e31\u0e4b\u0e27 adm-xxxx)'
            }
          ]
        }
      );
      console.log(`Successfully synced 6 commands for Guild: ${guildId}`);
    }
  } catch (error) {
    console.error('Failed to register commands:', error.message);
  }
}

client.once('ready', async () => {
  console.log(`Tamjai Bot ready as ${client.user.tag}`);
  await registerSlashCommands();
});

// --- ดักจับ Interaction (คำสั่ง, เมนู, ปุ่ม) ---
client.on('interactionCreate', async (interaction) => {
  try {
    // --- เปิดตั๋ว ---
    if (interaction.isButton() && interaction.customId === TICKET_OPEN_BUTTON_ID) {
      await interaction.deferReply({ ephemeral: true });
      const guild = interaction.guild;

      const open = await countOpenTickets(guild);
      if (open >= MAX_OPEN_TICKETS) {
        return interaction.editReply({
          content: `\u23f3 \u0e04\u0e34\u0e27\u0e40\u0e15\u0e47\u0e21\u0e41\u0e25\u0e49\u0e27 (${open}/${MAX_OPEN_TICKETS}) \u0e01\u0e23\u0e38\u0e13\u0e32\u0e23\u0e2d\u0e2a\u0e31\u0e01\u0e04\u0e23\u0e39\u0e48 \u0e41\u0e25\u0e49\u0e27\u0e25\u0e2d\u0e07\u0e2d\u0e35\u0e01\u0e04\u0e23\u0e31\u0e49\u0e07`
        });
      }

      const parent = await getTicketCategory(guild);
      const mine = guild.channels.cache.find(
        c => c.type === ChannelType.GuildText && c.parentId === parent.id &&
             c.name.startsWith('tj-') && c.permissionOverwrites.cache.has(interaction.user.id)
      );
      if (mine) {
        return interaction.editReply({ content: `\u2139\u0e04\u0e38\u0e13\u0e21\u0e35\u0e15\u0e31\u0e4b\u0e27\u0e40\u0e1b\u0e34\u0e14\u0e2d\u0e22\u0e39\u0e48\u0e41\u0e25\u0e49\u0e27: <#${mine.id}>` });
      }

      const orderCode = `TJ-${Math.floor(1000 + Math.random() * 9000)}`;
      const ch = await guild.channels.create({
        name: `tj-${orderCode.toLowerCase()}`,
        type: ChannelType.GuildText,
        parent: parent.id,
        permissionOverwrites: [
          { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
          {
            id: interaction.user.id,
            allow: [
              PermissionFlagsBits.ViewChannel,
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.ReadMessageHistory,
              PermissionFlagsBits.AttachFiles
            ]
          }
        ]
      });

      await ch.send({
        content: `<@${interaction.user.id}> \u0e2b\u0e49\u0e2d\u0e07\u0e2d\u0e2d\u0e40\u0e14\u0e2d\u0e23\u0e4c **${orderCode}**\n\u0e40\u0e25\u0e37\u0e2d\u0e01\u0e41\u0e1e\u0e47\u0e01\u0e40\u0e01\u0e08\u0e14\u0e49\u0e32\u0e19\u0e25\u0e48\u0e32\u0e07\u0e44\u0e14\u0e49\u0e40\u0e25\u0e22`,
        components: [buildPackageMenu()],
        allowed_mentions: { users: [interaction.user.id] }
      });
      await ch.send({ components: [buildCloseRow()] });

      return interaction.editReply({ content: `\u2705 \u0e40\u0e1b\u0e34\u0e14\u0e15\u0e31\u0e4b\u0e27\u0e41\u0e25\u0e49\u0e27: <#${ch.id}>` });
    }

    // --- เปิดตั๋วติดต่อแอดมิน (adm-xxxx หมวด ติดต่อแอดมิน) ---
    if (interaction.isButton() && interaction.customId === ADMIN_TICKET_BUTTON_ID) {
      await interaction.deferReply({ ephemeral: true });
      const guild = interaction.guild;

      const parent = await getTicketCategoryByName(guild, ADMIN_TICKET_CATEGORY_NAME);
      const mine = guild.channels.cache.find(
        c => c.type === ChannelType.GuildText && c.parentId === parent.id &&
             c.name.startsWith('adm-') && c.permissionOverwrites.cache.has(interaction.user.id)
      );
      if (mine) {
        return interaction.editReply({ content: `\u2139\u0e04\u0e38\u0e13\u0e21\u0e35\u0e2b\u0e49\u0e2d\u0e07\u0e2a\u0e2d\u0e1a\u0e16\u0e32\u0e21\u0e2d\u0e22\u0e39\u0e48\u0e41\u0e25\u0e49\u0e27: <#${mine.id}>` });
      }

      const ticketCode = `ADM-${Math.floor(1000 + Math.random() * 9000)}`;
      const ch = await guild.channels.create({
        name: `adm-${ticketCode.slice(-4)}`,
        type: ChannelType.GuildText,
        parent: parent.id,
        permissionOverwrites: [
          { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
          {
            id: interaction.user.id,
            allow: [
              PermissionFlagsBits.ViewChannel,
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.ReadMessageHistory,
              PermissionFlagsBits.AttachFiles
            ]
          },
          {
            id: client.user.id,
            allow: [
              PermissionFlagsBits.ViewChannel,
              PermissionFlagsBits.SendMessages,
              PermissionFlagsBits.ReadMessageHistory,
              PermissionFlagsBits.ManageChannels
            ]
          }
        ]
      });

      const embed = new EmbedBuilder()
        .setColor('#FFFFFF')
        .setTitle(`\ud83d\udcd9 \u0e15\u0e34\u0e14\u0e15\u0e48\u0e2d\u0e41\u0e2d\u0e14\u0e21\u0e34\u0e19 \u2014 ${ticketCode}`)
        .setDescription(
          '\u0e2a\u0e2d\u0e1a\u0e16\u0e32\u0e21\u0e02\u0e49\u0e2d\u0e21\u0e39\u0e25 \u0e2b\u0e23\u0e37\u0e2d\u0e41\u0e08\u0e49\u0e07\u0e1b\u0e31\u0e0d\u0e2b\u0e32\u0e01\u0e32\u0e23\u0e43\u0e0a\u0e49\u0e07\u0e32\u0e19\u0e44\u0e14\u0e49\u0e17\u0e35\u0e48\u0e2b\u0e49\u0e2d\u0e07\u0e19\u0e35\u0e49'
        )
        .setFooter({ text: 'Tamjai Shop' });
      if (SHOP_BANNER) embed.setImage(SHOP_BANNER);

      await ch.send({
        content: `<@${interaction.user.id}> \u0e17\u0e35\u0e21\u0e07\u0e32\u0e19\u0e08\u0e30\u0e15\u0e2d\u0e1a\u0e04\u0e38\u0e13\u0e43\u0e19\u0e2b\u0e49\u0e2d\u0e07\u0e19\u0e35\u0e49`,
        embeds: [embed],
        allowed_mentions: { users: [interaction.user.id] }
      });
      await ch.send({ components: [buildCloseRow()] });

      return interaction.editReply({ content: `\u2705 \u0e40\u0e1b\u0e34\u0e14\u0e2b\u0e49\u0e2d\u0e07\u0e2a\u0e2d\u0e1a\u0e16\u0e32\u0e21\u0e41\u0e25\u0e49\u0e27: <#${ch.id}>` });
    }

    // --- ปิดตั๋ว (แอดมินเท่านั้น) ---
    if (interaction.isButton() && interaction.customId === TICKET_CLOSE_BUTTON_ID) {
      const isAdmin = interaction.member.permissions.has(PermissionFlagsBits.ManageChannels);
      if (!isAdmin) {
        return interaction.reply({ content: '\u26d4 \u0e40\u0e09\u0e1e\u0e32\u0e30\u0e41\u0e2d\u0e14\u0e21\u0e34\u0e19\u0e40\u0e17\u0e48\u0e32\u0e19\u0e31\u0e49\u0e19\u0e17\u0e35\u0e48\u0e1b\u0e34\u0e14\u0e15\u0e31\u0e4b\u0e27\u0e44\u0e14\u0e49', ephemeral: true });
      }
      await interaction.reply({ content: '\ud83d\udd12 \u0e1b\u0e34\u0e14\u0e15\u0e31\u0e4b\u0e27\u0e41\u0e25\u0e49\u0e27 \u0e2b\u0e49\u0e2d\u0e07\u0e08\u0e30\u0e16\u0e39\u0e01\u0e25\u0e1a\u0e43\u0e19 5 \u0e27\u0e34\u0e19\u0e32\u0e17\u0e35', ephemeral: false });
      setTimeout(() => { interaction.channel.delete().catch(() => {}); }, 5000);
      return;
    }

    // 0. /setup-welcome \u2014 \u0e2a\u0e23\u0e49\u0e32\u0e07\u0e2b\u0e49\u0e2d\u0e07\u0e15\u0e49\u0e2d\u0e19\u0e23\u0e31\u0e1a + \u0e1b\u0e38\u0e48\u0e21\u0e23\u0e31\u0e1a\u0e22\u0e28
    if (interaction.isChatInputCommand() && interaction.commandName === 'setup-welcome') {
      await interaction.deferReply({ ephemeral: true });
      const guild = interaction.guild;
      const role = guild.roles.cache.find(r => r.name === CUSTOMER_ROLE_NAME || r.name.startsWith(CUSTOMER_ROLE_NAME));

      let ch = guild.channels.cache.find(c => c.type === ChannelType.GuildText && c.name === 'welcome');
      if (!ch) {
        ch = await guild.channels.create({ name: 'welcome', type: ChannelType.GuildText });
      }

      const everyone = guild.roles.everyone;
      await ch.permissionOverwrites.edit(everyone, { ViewChannel: true });
      await ch.permissionOverwrites.edit(client.user.id, {
        ViewChannel: true, SendMessages: true, ManageChannels: true
      }).catch(() => {});
      if (role) {
        await ch.permissionOverwrites.edit(role, { ViewChannel: false }).catch(() => {});
      }

      await ch.send(buildVerifyPanel());
      const note = role
        ? 'ok'
        : `\u26a0\u0e22\u0e31\u0e07\u0e44\u0e21\u0e48\u0e1e\u0e1a\u0e22\u0e28\u0e0a\u0e37\u0e48\u0e2d ${CUSTOMER_ROLE_NAME} \u0e01\u0e23\u0e38\u0e13\u0e32\u0e2a\u0e23\u0e49\u0e32\u0e07\u0e22\u0e28\u0e01\u0e48\u0e2d\u0e19`;
      return interaction.editReply({ content: `\u2705 \u0e2a\u0e23\u0e49\u0e32\u0e07\u0e2b\u0e49\u0e2d\u0e07\u0e15\u0e49\u0e2d\u0e19\u0e23\u0e31\u0e1a\u0e41\u0e25\u0e30\u0e1b\u0e38\u0e48\u0e21\u0e40\u0e23\u0e35\u0e22\u0e1a\u0e23\u0e49\u0e2d\u0e22 (${note})` });
    }

    // 0.1 \u0e1b\u0e38\u0e48\u0e21\u0e22\u0e37\u0e19\u0e22\u0e31\u0e19\u0e15\u0e31\u0e27\u0e15\u0e19
    if (interaction.isButton() && interaction.customId === VERIFY_BUTTON_ID) {
      await interaction.deferReply({ ephemeral: true });
      const guild = interaction.guild;
      const role = guild.roles.cache.find(r => r.name === CUSTOMER_ROLE_NAME || r.name.startsWith(CUSTOMER_ROLE_NAME));
      if (!role) {
        return interaction.editReply({ content: '\u26a0\u0e23\u0e30\u0e1a\u0e1a\u0e22\u0e31\u0e07\u0e44\u0e21\u0e48\u0e1e\u0e23\u0e49\u0e2d\u0e21 \u0e01\u0e23\u0e38\u0e13\u0e32\u0e15\u0e34\u0e14\u0e15\u0e48\u0e2d\u0e41\u0e2d\u0e14\u0e21\u0e34\u0e19' });
      }
      // \u0e01\u0e14\u0e0b\u0e49\u0e33 = \u0e44\u0e21\u0e48\u0e17\u0e33\u0e2d\u0e30\u0e44\u0e23 \u0e41\u0e08\u0e49\u0e07\u0e27\u0e48\u0e32\u0e22\u0e37\u0e19\u0e22\u0e31\u0e19\u0e41\u0e25\u0e49\u0e27
      if (interaction.member.roles.cache.has(role.id)) {
        return interaction.editReply({ content: '\u2705 \u0e04\u0e38\u0e13\u0e22\u0e37\u0e19\u0e22\u0e31\u0e19\u0e15\u0e31\u0e27\u0e15\u0e19\u0e44\u0e1b\u0e41\u0e25\u0e49\u0e27 \u0e44\u0e1b\u0e17\u0e35\u0e48\u0e2b\u0e49\u0e2d\u0e07\u0e2a\u0e31\u0e48\u0e07\u0e07\u0e32\u0e19\u0e44\u0e14\u0e49\u0e40\u0e25\u0e22' });
      }
      try {
        await interaction.member.roles.add(role);
      } catch (e) {
        console.error('Role add failed:', e.message);
        return interaction.editReply({ content: '\u26a0\u0e40\u0e1e\u0e34\u0e48\u0e21\u0e22\u0e28\u0e44\u0e21\u0e48\u0e2a\u0e33\u0e40\u0e23\u0e47\u0e08 \u0e01\u0e23\u0e38\u0e13\u0e32\u0e41\u0e08\u0e49\u0e07\u0e41\u0e2d\u0e14\u0e21\u0e34\u0e19' });
      }
      console.log(`\u2705 ${interaction.user.tag} verified as ${CUSTOMER_ROLE_NAME}`);
      return interaction.editReply({ content: '\u2705 \u0e22\u0e34\u0e19\u0e14\u0e35\u0e15\u0e49\u0e2d\u0e19\u0e23\u0e31\u0e1a! \u0e2b\u0e49\u0e2d\u0e07\u0e2a\u0e31\u0e48\u0e07\u0e07\u0e32\u0e19\u0e40\u0e1b\u0e34\u0e14\u0e43\u0e2b\u0e49\u0e04\u0e38\u0e13\u0e41\u0e25\u0e49\u0e27 \u0e44\u0e1b\u0e40\u0e25\u0e37\u0e2d\u0e01\u0e41\u0e1e\u0e47\u0e01\u0e40\u0e01\u0e08\u0e44\u0e14\u0e49\u0e40\u0e25\u0e22' });
    }

    // 0.15 /setup-dticket ลบห้องตั๋วทั้งหมด (แอดมินเท่านั้น)
    if (interaction.isChatInputCommand() && interaction.commandName === 'setup-dticket') {
      const isAdmin = interaction.member.permissions.has(PermissionFlagsBits.ManageChannels);
      if (!isAdmin) {
        return interaction.reply({ content: '\u26d4 \u0e40\u0e09\u0e1e\u0e32\u0e30\u0e41\u0e2d\u0e14\u0e21\u0e34\u0e19\u0e40\u0e17\u0e48\u0e32\u0e19\u0e31\u0e49\u0e19\u0e17\u0e35\u0e48\u0e25\u0e1a\u0e15\u0e31\u0e4b\u0e27\u0e44\u0e14\u0e49', ephemeral: true });
      }
      await interaction.deferReply({ ephemeral: true });
      const removed = await deleteAllTickets(interaction.guild);
      const list = removed.length ? removed.join('\n') : '\u0e44\u0e21\u0e48\u0e21\u0e35\u0e2b\u0e49\u0e2d\u0e07\u0e15\u0e31\u0e4b\u0e27\u0e17\u0e35\u0e48\u0e15\u0e49\u0e2d\u0e07\u0e25\u0e1a';
      return interaction.editReply({ content: `\ud83c\udf9f\ufe0f \u0e25\u0e1a\u0e2b\u0e49\u0e2d\u0e07\u0e15\u0e31\u0e4b\u0e27\u0e40\u0e23\u0e35\u0e22\u0e1a\u0e23\u0e49\u0e2d\u0e22 (${removed.length})\n${list}` });
    }

    // 0.2 /setup-delete ลบห้องทั้งหมด (แอดมินเท่านั้น)
    if (interaction.isChatInputCommand() && interaction.commandName === 'setup-delete') {
      const isAdmin = interaction.member.permissions.has(PermissionFlagsBits.ManageChannels);
      if (!isAdmin) {
        return interaction.reply({ content: '\u26d4 \u0e40\u0e09\u0e1e\u0e32\u0e30\u0e41\u0e2d\u0e14\u0e21\u0e34\u0e19\u0e40\u0e17\u0e48\u0e32\u0e19\u0e31\u0e49\u0e19\u0e17\u0e35\u0e48\u0e25\u0e1a\u0e44\u0e14\u0e49', ephemeral: true });
      }
      await interaction.deferReply({ ephemeral: true });
      const { removed, kept } = await deleteServer(interaction.guild);
      const removedText = removed.length ? removed.join('\n') : '\u0e44\u0e21\u0e48\u0e21\u0e35\u0e2b\u0e49\u0e2d\u0e07\u0e17\u0e35\u0e48\u0e15\u0e49\u0e2d\u0e07\u0e25\u0e1a';
      const keptText = kept.length ? kept.join('\n') : '-';
      return interaction.editReply({
        content:
          `\ud83d\uddd1\ufe0f \u0e25\u0e49\u0e32\u0e07\u0e40\u0e2a\u0e34\u0e23\u0e4c\u0e1f\u0e40\u0e27\u0e2d\u0e23\u0e4c\u0e40\u0e23\u0e35\u0e22\u0e1a\u0e23\u0e49\u0e2d\u0e22\n\n` +
          `\u2705 \u0e25\u0e1a\u0e41\u0e25\u0e49\u0e27 (${removed.length})\n${removedText}\n\n` +
          `\ud83d\udc9a \u0e40\u0e01\u0e47\u0e1a\u0e44\u0e27\u0e49 (${kept.length})\n${keptText}`
      });
    }

    // 0.3 /setup-server
    if (interaction.isChatInputCommand() && interaction.commandName === 'setup-server') {
      if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageChannels)) return interaction.reply({ content: 'ต้องมีสิทธิ์จัดการห้อง', ephemeral: true });
      await interaction.deferReply({ ephemeral: true });
      const created = await setupServer(interaction.guild);
      const summary = created.length ? created.join('\n') : 'no changes needed';
      return interaction.editReply({ content: `server structure ready\n${summary}` });
    }

    // 1. แอดมินพิมพ์ /setup-shop
    if (interaction.isChatInputCommand() && interaction.commandName === 'setup-shop') {
      const shopEmbed = new EmbedBuilder()
        .setColor('#FFFFFF')
        .setTitle('🌾 ยินดีต้อนรับสู่ Tamjai Shop')
        .setDescription(
          'บริการฟาร์มเกมด้วยระบบ **Macro แท้ 100%** ไม่ฉีดสคริปต์ ปลอดภัย ไร้กังวลเรื่องโดนแบน\n\n' +
          '📌 **วิธีสั่งจ้างงาน:**\n' +
          '• เลือกแพ็กเกจที่ต้องการด้านล่างนี้ได้เลย\n' +
          '• บอทจะเปิดห้องส่วนตัว `#tj-xxxx` พร้อม QR พร้อมเพย์ให้ทันที'
        )
        .setFooter({ text: 'Tamjai Shop • Macro Auto-Farming' });
      if (SHOP_BANNER) shopEmbed.setImage(SHOP_BANNER);

      await interaction.reply({ content: '\u0e2a\u0e23\u0e49\u0e32\u0e07\u0e41\u0e1c\u0e07\u0e2b\u0e19\u0e49\u0e32\u0e23\u0e49\u0e32\u0e19\u0e40\u0e23\u0e35\u0e22\u0e1a\u0e23\u0e49\u0e2d\u0e22\u0e41\u0e25\u0e49\u0e27!', ephemeral: true });
      return interaction.channel.send(buildOpenTicketPanel());
    }

    // 2. ลูกค้าเลือกแพ็กเกจจากเมนู
    // --- แอดมินกดยืนยัน เริ่มงานได้ ---
    if (interaction.isButton() && interaction.customId.startsWith('order_confirm_')) {
      const isAdmin = interaction.member.permissions.has(PermissionFlagsBits.ManageChannels);
      if (!isAdmin) {
        return interaction.reply({ content: '\u26d4 \u0e40\u0e09\u0e1e\u0e32\u0e30\u0e41\u0e2d\u0e14\u0e21\u0e34\u0e19\u0e40\u0e17\u0e48\u0e32\u0e19\u0e31\u0e49\u0e19\u0e17\u0e35\u0e48\u0e01\u0e14\u0e22\u0e37\u0e19\u0e22\u0e31\u0e19\u0e44\u0e14\u0e49', ephemeral: true });
      }
      const orderCode = interaction.customId.replace('order_confirm_', '');
      const { data: order } = await supabase.from('orders')
        .select('id, order_code, status').eq('order_code', orderCode).maybeSingle();
      if (!order) {
        return interaction.reply({ content: '\u274c \u0e44\u0e21\u0e48\u0e1e\u0e1a\u0e2d\u0e2d\u0e40\u0e14\u0e2d\u0e23\u0e4c\u0e19\u0e35\u0e49', ephemeral: true });
      }
      const { error } = await supabase.from('orders')
        .update({ status: 'active' }).eq('id', order.id);
      if (error) {
        console.error('Confirm order failed:', error.message);
        return interaction.reply({ content: '\u26a0\u0e22\u0e37\u0e19\u0e22\u0e31\u0e19\u0e44\u0e21\u0e48\u0e2a\u0e33\u0e40\u0e23\u0e47\u0e08', ephemeral: true });
      }
      const { data: ord } = await supabase.from('orders')
        .select('package_name').eq('id', order.id).maybeSingle();
      await interaction.reply({ content: '\u2705 \u0e22\u0e37\u0e19\u0e22\u0e31\u0e19\u0e41\u0e25\u0e49\u0e27', ephemeral: true });
      await interaction.channel.send(
        buildStartedPanel(orderCode, ord?.package_name || '')
      ).catch(() => {});
      return;
    }

    // --- แอดมินแจ้งข้อผิดพลาด Username/Password ---
    if (interaction.isButton() && interaction.customId.startsWith('order_problem_')) {
      const isAdmin = interaction.member.permissions.has(PermissionFlagsBits.ManageChannels);
      if (!isAdmin) {
        return interaction.reply({ content: '\u26d4 \u0e40\u0e09\u0e1e\u0e32\u0e30\u0e41\u0e2d\u0e14\u0e21\u0e34\u0e19\u0e40\u0e17\u0e48\u0e32\u0e19\u0e31\u0e49\u0e19\u0e17\u0e35\u0e48\u0e41\u0e08\u0e49\u0e07\u0e02\u0e49\u0e2d\u0e1c\u0e34\u0e14\u0e1e\u0e25\u0e32\u0e14\u0e44\u0e14\u0e49', ephemeral: true });
      }
      const orderCode = interaction.customId.replace('order_problem_', '');
      const warn = new EmbedBuilder()
        .setColor('#FFFFFF')
        .setTitle('\u26a0\ufe0f \u0e02\u0e49\u0e2d\u0e21\u0e39\u0e25\u0e44\u0e21\u0e48\u0e16\u0e39\u0e01\u0e15\u0e49\u0e2d\u0e07')
        .setDescription(
          'Username \u0e2b\u0e23\u0e37\u0e2d Password \u0e17\u0e35\u0e48\u0e01\u0e23\u0e2d\u0e01\u0e44\u0e21\u0e48\u0e16\u0e39\u0e01\u0e15\u0e49\u0e2d\u0e07\n' +
          '\u0e01\u0e23\u0e38\u0e13\u0e32\u0e01\u0e14\u0e1b\u0e38\u0e48\u0e21 **\u0e01\u0e23\u0e2d\u0e01 USERNAME / PASSWORD** \u0e14\u0e49\u0e32\u0e19\u0e25\u0e48\u0e32\u0e07\u0e40\u0e1e\u0e37\u0e48\u0e2d\u0e41\u0e01\u0e49\u0e44\u0e02\u0e43\u0e2b\u0e21\u0e48'
        )
        .setFooter({ text: `\u0e2d\u0e2d\u0e40\u0e14\u0e2d\u0e23\u0e4c ${orderCode}` });
      await interaction.reply({ embeds: [warn] });
      return;
    }

    // --- เปิดฟอร์มกรอก ID / PASSWORD ---
    if (interaction.isButton() && interaction.customId.startsWith('open_creds_')) {
      const orderCode = interaction.customId.replace('open_creds_', '');
      const modal = new ModalBuilder()
        .setCustomId(`creds_${orderCode}`)
        .setTitle('\u0e02\u0e49\u0e2d\u0e21\u0e39\u0e25\u0e1a\u0e31\u0e0d\u0e0a\u0e35\u0e40\u0e01\u0e21')
        .addComponents(
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('game_id')
              .setLabel('USERNAME')
              .setStyle(TextInputStyle.Short)
              .setRequired(true)
          ),
          new ActionRowBuilder().addComponents(
            new TextInputBuilder()
              .setCustomId('game_password')
              .setLabel('PASSWORD')
              .setStyle(TextInputStyle.Short)
              .setRequired(true)
          )
        );
      return interaction.showModal(modal);
    }

    // --- รับข้อมูลจาก Modal ---
    if (interaction.isModalSubmit() && interaction.customId.startsWith('creds_')) {
      const orderCode = interaction.customId.replace('creds_', '');
      const gameId = interaction.fields.getTextInputValue('game_id');
      const gamePw = interaction.fields.getTextInputValue('game_password');

      const { data: order } = await supabase.from('orders')
        .select('id, order_code, status')
        .eq('order_code', orderCode).maybeSingle();
      if (!order) {
        return interaction.reply({ content: '\u274c \u0e44\u0e21\u0e48\u0e1e\u0e1a\u0e2d\u0e2d\u0e40\u0e14\u0e2d\u0e23\u0e4c\u0e19\u0e35\u0e49', ephemeral: true });
      }

      const { error } = await supabase.from('orders')
        .update({ game_id: gameId, game_password: gamePw })
        .eq('id', order.id);
      if (error) {
        console.error('Save credentials failed:', error.message);
        return interaction.reply({ content: '\u26a0\u0e1a\u0e31\u0e19\u0e17\u0e36\u0e01\u0e02\u0e49\u0e2d\u0e21\u0e39\u0e25\u0e44\u0e21\u0e48\u0e2a\u0e33\u0e40\u0e23\u0e47\u0e08 \u0e01\u0e23\u0e38\u0e13\u0e32\u0e41\u0e08\u0e49\u0e07\u0e41\u0e2d\u0e14\u0e21\u0e34\u0e19', ephemeral: true });
      }

      console.log(`\ud83d\udd10 Credentials saved for ${orderCode}`);
      await interaction.reply({ content: '\u2705 \u0e1a\u0e31\u0e19\u0e17\u0e36\u0e01\u0e02\u0e49\u0e2d\u0e21\u0e39\u0e25\u0e40\u0e23\u0e35\u0e22\u0e1a\u0e23\u0e49\u0e2d\u0e22', ephemeral: true });

      // \u0e2a\u0e48\u0e07\u0e1b\u0e38\u0e48\u0e21\u0e41\u0e2d\u0e14\u0e21\u0e34\u0e19\u0e40\u0e02\u0e49\u0e32\u0e2b\u0e49\u0e2d\u0e07\u0e2b\u0e25\u0e31\u0e07\u0e25\u0e39\u0e01\u0e04\u0e49\u0e32\u0e01\u0e23\u0e2d\u0e01\u0e02\u0e49\u0e2d\u0e21\u0e39\u0e25\u0e41\u0e25\u0e49\u0e27
      await interaction.channel.send({
        content: `\ud83d\udc64 \u0e25\u0e39\u0e01\u0e04\u0e49\u0e32\u0e01\u0e23\u0e2d\u0e01\u0e02\u0e49\u0e2d\u0e21\u0e39\u0e25\u0e40\u0e01\u0e21\u0e40\u0e23\u0e35\u0e22\u0e1a\u0e23\u0e49\u0e2d\u0e22 \u0e23\u0e2d\u0e41\u0e2d\u0e14\u0e21\u0e34\u0e19\u0e15\u0e23\u0e27\u0e08\u0e2a\u0e2d\u0e1a \u0e2d\u0e2d\u0e40\u0e14\u0e2d\u0e23\u0e4c **${orderCode}**`,
        components: [buildAdminReviewPanel(orderCode)]
      }).catch(() => {});
      return;
    }


    if (interaction.isStringSelectMenu() && interaction.customId === 'select_tamjai_package') {
      await interaction.deferReply({ ephemeral: true });

      const selectedKey = interaction.values[0];
      const pkg = PACKAGES[selectedKey];
      if (!pkg) return interaction.editReply({ content: '\u0e44\u0e21\u0e48\u0e1e\u0e1a\u0e41\u0e1e\u0e47\u0e01\u0e40\u0e01\u0e08\u0e17\u0e35\u0e48\u0e40\u0e25\u0e37\u0e2d\u0e01' });

      // \u0e43\u0e0a\u0e49\u0e2b\u0e49\u0e2d\u0e07\u0e15\u0e31\u0e4b\u0e27\u0e17\u0e35\u0e48\u0e40\u0e1b\u0e34\u0e14\u0e44\u0e27\u0e49\u0e41\u0e25\u0e49\u0e27 \u2014 \u0e44\u0e21\u0e48\u0e2a\u0e23\u0e49\u0e32\u0e07\u0e2b\u0e49\u0e2d\u0e07\u0e0b\u0e49\u0e33
      const channel = interaction.channel;

      const { data: defaultWorker } = await supabase
        .from('workers')
        .select('id, owner_id')
        .eq('active', true)
        .limit(1)
        .maybeSingle();

      // \u0e2b\u0e32\u0e23\u0e2b\u0e31\u0e2a\u0e2d\u0e2d\u0e40\u0e14\u0e2d\u0e23\u0e4c\u0e08\u0e32\u0e01\u0e0a\u0e37\u0e48\u0e2d\u0e2b\u0e49\u0e2d\u0e07 (tj-xxxx)
      const nameMatch = (channel.name || '').match(/tj-(\d{4})/i);
      const orderCode = nameMatch ? `TJ-${nameMatch[1]}` : `TJ-${Math.floor(1000 + Math.random() * 9000)}`;

      const { data: existing } = await supabase.from('orders')
        .select('id, order_code, status')
        .eq('channel_id', channel.id)
        .maybeSingle();

      if (existing && existing.status !== 'pending_payment') {
        return interaction.editReply({ content: '\u2139\u0e2d\u0e2d\u0e40\u0e14\u0e2d\u0e23\u0e4c\u0e19\u0e35\u0e49\u0e14\u0e33\u0e40\u0e19\u0e34\u0e19\u0e01\u0e32\u0e23\u0e41\u0e25\u0e49\u0e27' });
      }

      const payload = {
        order_code: orderCode,
        customer_discord_id: interaction.user.id,
        channel_id: channel.id,
        package_name: pkg.name,
        target: pkg.target,
        metric: pkg.metric,
        progress: 0,
        status: 'pending_payment',
        payment_method: 'transfer'
      };
      if (defaultWorker) {
        payload.owner_id = defaultWorker.owner_id;
        payload.worker_id = defaultWorker.id;
      }

      let savedId = existing?.id;
      if (existing) {
        const { error } = await supabase.from('orders').update(payload).eq('id', existing.id);
        if (error) {
          console.error('Order update error:', error.message);
          return interaction.editReply({ content: '\u274c \u0e2d\u0e31\u0e1e\u0e40\u0e14\u0e15\u0e2d\u0e2d\u0e40\u0e14\u0e2d\u0e23\u0e4c\u0e44\u0e21\u0e48\u0e2a\u0e33\u0e40\u0e23\u0e47\u0e08' });
        }
      } else {
        const { data, error } = await supabase.from('orders').insert(payload).select('id').single();
        if (error) {
          console.error('Order insert error:', error.message);
          return interaction.editReply({ content: '\u274c \u0e2a\u0e23\u0e49\u0e32\u0e07\u0e2d\u0e2d\u0e40\u0e14\u0e2d\u0e23\u0e4c\u0e44\u0e21\u0e48\u0e2a\u0e33\u0e40\u0e23\u0e47\u0e08' });
        }
        savedId = data?.id;
      }

      // \u0e41\u0e2a\u0e14\u0e07\u0e23\u0e32\u0e22\u0e25\u0e30\u0e40\u0e2d\u0e35\u0e22\u0e14\u0e41\u0e1e\u0e47\u0e01\u0e40\u0e01\u0e08 + QR + \u0e43\u0e2b\u0e49\u0e41\u0e19\u0e1a\u0e2a\u0e25\u0e34\u0e1b\u0e17\u0e31\u0e19\u0e17\u0e35
      await channel.send(buildPaymentCard(orderCode, pkg));

      return interaction.editReply({ content: `\u2705 \u0e40\u0e25\u0e37\u0e2d\u0e01\u0e41\u0e1e\u0e47\u0e01\u0e40\u0e01\u0e08\u0e41\u0e25\u0e49\u0e27 \u0e40\u0e25\u0e37\u0e2d\u0e01\u0e27\u0e34\u0e18\u0e35\u0e0a\u0e33\u0e23\u0e30\u0e44\u0e14\u0e49\u0e40\u0e25\u0e22` });
    }

    // 3. ปุ่มในการ์ดควบคุม
    if (interaction.isButton()) {
      const parts = interaction.customId.split('_');
      const actionType = parts[1]; // 'screen' หรือ 'pause'
      const orderCode = parts.slice(2).join('_');

      // --- ปุ่ม 📸 ดูจอเกม ---
      if (actionType === 'screen') {
        await interaction.deferReply({ ephemeral: false });
        console.log(`📸 Fetching screen for Order: [${orderCode}], Channel: [${interaction.channelId}]`);

        let order = null;
        const { data: orderData, error: orderErr } = await supabase
          .from('orders')
          .select('id, order_code, worker_id, progress, target, metric')
          .or(`order_code.eq.${orderCode},channel_id.eq.${interaction.channelId}`)
          .maybeSingle();

        if (!orderErr && orderData) {
          order = orderData;
        }

        let reportQuery = supabase
          .from('match_reports')
          .select('screenshot_url, result, map_name, session_time, completion_time, pearls_session, created_at')
          .not('screenshot_url', 'is', null)
          .order('created_at', { ascending: false })
          .limit(1);

        if (order?.worker_id) {
          reportQuery = reportQuery.eq('worker_id', order.worker_id);
        }

        const { data: reports } = await reportQuery;
        const latestReport = reports?.[0];

        if (!latestReport || !latestReport.screenshot_url) {
          return interaction.editReply({
            content: '⏳ ยังไม่พบภาพหน้าจอของเครื่องฟาร์ม (เครื่องอาจกำลังเริ่มรอบใหม่ กรุณารอสักครู่)'
          });
        }

        const displayCode = order?.order_code || orderCode;
        const screenEmbed = new EmbedBuilder()
          .setColor('#FFFFFF')
          .setTitle(`📸 ภาพหน้าจอปัจจุบัน [${displayCode}]`)
          .setDescription('ดึงภาพจากเซสชันการฟาร์มล่าสุด')
          .addFields(
            { name: '🎯 ความคืบหน้า', value: `${order?.progress || 0} / ${order?.target || 0} Pearls`, inline: true },
            { name: '🎮 แมพ / ผลการเล่น', value: `${latestReport.map_name || 'N/A'} (${latestReport.result || 'Unknown'})`, inline: true },
            { name: '⏱️ เวลาในรอบ', value: `${latestReport.session_time || latestReport.completion_time || 'N/A'}`, inline: true }
          )
          .setImage(latestReport.screenshot_url)
          .setFooter({ text: 'Tamjai Screen Live • อัปเดตอัตโนมัติตามรอบฟาร์ม' })
          .setTimestamp(new Date(latestReport.created_at));

        return interaction.editReply({
          content: `ภาพหน้าจอล่าสุดของออเดอร์ **${displayCode}** มาแล้วครับ:`,
          embeds: [screenEmbed]
        });
      }

      // --- ปุ่ม ⏸️ พักฟาร์ม ---
      if (actionType === 'pause') {
        await interaction.reply({
          content: `⏸️ บันทึกคำขอพักงานออเดอร์ **${orderCode}** เรียบร้อยแล้ว`,
          ephemeral: false
        });
      }
    }
        // --- /setup-admticket ---
    if (interaction.isChatInputCommand() && interaction.commandName === 'setup-admticket') {
      await interaction.deferReply({ ephemeral: true });
      await interaction.channel.send(buildAdminTicketPanel());
      return interaction.editReply({ content: '✅ สร้างแผงติดต่อแอดมินเรียบร้อย' });
    }

  } catch (err) {
    console.error('Interaction error:', err);
    if (interaction.deferred && !interaction.replied && interaction.isStringSelectMenu() && interaction.customId === 'select_tamjai_package') {
      await interaction.editReply({ content: 'เลือกแพ็กเกจไม่สำเร็จ กรุณาลองอีกครั้งหรือติดต่อแอดมิน' }).catch(() => {});
    } else if (!interaction.replied && !interaction.deferred) {
      await interaction.reply({ content: 'เกิดข้อผิดพลาดในการประมวลผล', ephemeral: true }).catch(() => {});
    }
  }
});

// --- ดักอ่านรีพอร์ตผลแมตช์ (โค้ดเดิม) ---
client.on('messageCreate', async (message) => {
  try {
    if (message.author?.bot && !message.webhookId) return;

    // [SLIP] ลูกค้าแนบสลิปในห้องออเดอร์โอนตรง -> ตรวจอัตโนมัติ
    const hasImage = [...message.attachments.values()].some(a => (a.contentType || '').startsWith('image/'));
    if (hasImage) {
      const { data: slipOrder } = await supabase
        .from('orders')
        .select('id, order_code, channel_id, package_name, target, metric, status, payment_method, created_at, customer_discord_id')
        .eq('channel_id', message.channelId)
        .eq('status', 'pending_payment')
        .maybeSingle();

      if (slipOrder) {
        if (slipOrder.customer_discord_id && slipOrder.customer_discord_id !== message.author.id) {
          return;
        }
        await settleTransferOrder(slipOrder, message);
        return;
      }
    }

    const { data: worker, error: workerError } = await supabase
      .from('workers').select('id, owner_id, name, active')
      .eq('discord_channel_id', message.channelId).eq('active', true).maybeSingle();
    if (workerError) throw workerError;
    if (!worker) {
  console.log(`⚠️ No worker found for channel ${message.channelId}`);
  return;
}
    if (!message.content && message.embeds.length === 0) return;

    const report = parseReport(message);

    // ข้ามตาที่อ่านผลไม่ได้ (unknown)
    if (!['victory', 'defeat'].includes(report.result)) {
      console.log(`⏭️ Skipped report (result=${report.result}) from worker ${worker.name}`);
      return;
    }
    const screenshotUrl = await persistScreenshot(report.screenshot_url, worker.owner_id, report.source_message_id);

    const { error } = await supabase.from('match_reports').upsert({
      worker_id: worker.id,
      owner_id: worker.owner_id,
      result: report.result,
      map_name: report.map_name,
      mode: report.mode,
      completion_time: report.completion_time,
      session_time: report.session_time,
      wins_losses: report.wins_losses,
      pearls_session: report.pearls_session,
      raw_text: report.raw_text,
      screenshot_url: screenshotUrl,
      source_message_id: report.source_message_id,
      source_channel_id: report.source_channel_id,
      source_guild_id: report.source_guild_id,
      source_created_at: report.source_created_at
    }, { onConflict: 'source_message_id' });
    if (error) throw error;

    await updateOrderProgress(worker, report);
    await updateTimeProgress(worker, report);
    console.log(`Saved report from worker ${worker.name}: ${report.result}`);
  } catch (error) {
    console.error('Could not process Discord report:', error.message);
  }
});

client.login(process.env.DISCORD_BOT_TOKEN);