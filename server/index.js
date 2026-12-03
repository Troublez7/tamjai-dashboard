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

// [SLIP] รูป QR พร้อมเพย์รับเงินของร้าน
const SHOP_QR_URL = process.env.SHOP_QR_URL || '';

// [ROLE] รูปที่แสดงบนการ์ดต้อนรับ
const WELCOME_BANNER_URL = process.env.WELCOME_BANNER_URL || '';

// [SLIP] ช่องทางทรูมันนี่ (แสดงข้อมูลเท่านั้น)
const SHOP_TRUEMONEY = {
  label: 'TrueMoney Wallet',
  accountNumber: '081-039-4483',
  accountName: 'นาย โชติพัฒน์ จึงเจริญกิจ'
};

// [ROLE] ยศลูกค้า + ปุ่มรับยศที่ห้องต้อนรับ
const CUSTOMER_ROLE_NAME = 'Customer';
const VERIFY_BUTTON_ID = 'verify_customer';

function buildVerifyPanel() {
  const embed = new EmbedBuilder()
    .setColor('#FFFFFF')
    .setTitle('🎉 ยินดีต้อนรับสู่ Tamjai')
    .setDescription(
      'กดปุ่มด้านล่างเพื่อเปิดสิทธิ์สมาชิก แล้วห้องสั่งงานจะปรากฏให้เห็นทันที'
    )
    .setFooter({ text: 'Tamjai Shop • กดปุ่มเพื่อเริ่มใช้งาน' });

  if (WELCOME_BANNER_URL) embed.setImage(WELCOME_BANNER_URL);

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(VERIFY_BUTTON_ID)
      .setLabel('ยืนยันตัวตน')
      .setStyle(ButtonStyle.Secondary)
      .setEmoji('✅')
  );

  return { embeds: [embed], components: [row] };
}

// [TICKET] ระบบตั๋ว
const TICKET_OPEN_BUTTON_ID = 'ticket_open';
const TICKET_CLOSE_BUTTON_ID = 'ticket_close';
const TICKET_CATEGORY_NAME = '🎟️ ตัว';
const MAX_OPEN_TICKETS = 50;

function buildOpenTicketPanel() {
  const embed = new EmbedBuilder()
    .setColor('#FFFFFF')
    .setTitle('🌾 Tamjai Shop')
    .setDescription(
      'บริการฟาร์มเกมด้วยระบบ Macro แท้ 100%\n\n' +
      'กดปุ่มด้านล่างเพื่อเปิดห้องสั่งงานส่วนตัว แล้วเลือกแพ็กเกจได้เลย'
    )
    .setFooter({ text: 'Tamjai Shop' });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(TICKET_OPEN_BUTTON_ID)
      .setLabel('เปิดตั๋ว')
      .setStyle(ButtonStyle.Secondary)
      .setEmoji('🎟️')
  );
  return { embeds: [embed], components: [row] };
}

function buildCloseRow() {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(TICKET_CLOSE_BUTTON_ID)
      .setLabel('ปิดตั๋ว (แอดมิน)')
      .setStyle(ButtonStyle.Secondary)
      .setEmoji('🔒')
  );
}

function buildCredentialsPrompt(orderCode) {
  const embed = new EmbedBuilder()
    .setColor('#FFFFFF')
    .setTitle('🔐 กรอกข้อมูลบัญชีเกม')
    .setDescription(
      'กดปุ่มด้านล่างเพื่อกรอก **USERNAME** และ **PASSWORD**\n' +
      'ข้อมูลจะถูกส่งแบบส่วนตัว ไม่ปรากฏในห้อง'
    )
    .setFooter({ text: `ออเดอร์ ${orderCode}` });

  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`open_creds_${orderCode}`)
      .setLabel('กรอก USERNAME / PASSWORD')
      .setStyle(ButtonStyle.Secondary)
      .setEmoji('🔐')
  );
  return { embeds: [embed], components: [row] };
}

function buildAdminReviewPanel(orderCode) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(`order_confirm_${orderCode}`)
      .setLabel('ยืนยัน')
      .setStyle(ButtonStyle.Secondary)
      .setEmoji('✅'),
    new ButtonBuilder()
      .setCustomId(`order_problem_${orderCode}`)
      .setLabel('ข้อผิดพลาด')
      .setStyle(ButtonStyle.Secondary)
      .setEmoji('⚠️')
  );
}

function buildStartedPanel(orderCode, pkgName) {
  const embed = new EmbedBuilder()
    .setColor('#FFFFFF')
    .setTitle('✅ กำลังเริ่มงาน')
    .setDescription(`ออเดอร์ **${orderCode}** — ${pkgName}\nติดตามความคืบหน้าได้ที่แดชบอร์ด`)
    .setFooter({ text: 'Tamjai Shop' });
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setLabel('เช็คงาน')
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
      description: `${pkg.price} บาท`,
      value: key
    }));
  options.push({
    label: 'โอนตรงพร้อมเพย์ (แนบสลิป)',
    description: 'โอนเข้าบัญชีร้าน แล้วส่งรูปสลิปในห้องงาน',
    value: 'pkg_transfer'
  });
  return new ActionRowBuilder().addComponents(
    new StringSelectMenuBuilder()
      .setCustomId('select_tamjai_package')
      .setPlaceholder('🎯 เลือกแพ็กเกจที่ต้องการ...')
      .addOptions(options)
  );
}

function buildPaymentCard(orderCode, pkg) {
  const target = pkg.price;
  const embed = new EmbedBuilder()
    .setColor('#FFFFFF')
    .setTitle(`🧾 ออเดอร์ ${orderCode}`)
    .addFields(
      { name: '📦 แพ็กเกจ', value: pkg.name, inline: true },
      { name: '🎯 เป้าหมาย', value: formatTarget(pkg.metric, pkg.target), inline: true },
      { name: '💰 ยอดชำระ', value: `${target} บาท`, inline: true },
      {
        name: '🏦 โอนเข้าธนาคาร',
        value: `${SHOP_BANK.bankName} ( ${SHOP_BANK.accountNumber} )\n${SHOP_BANK.accountName}`,
        inline: false
      },
      {
        name: '📱 โอนเข้า TrueMoney',
        value: `TrueMoney ( ${SHOP_TRUEMONEY.accountNumber} )\n${SHOP_TRUEMONEY.accountName}`,
        inline: false
      },
      {
        name: '📌 วิธีชำระเงิน',
        value: '1. สแกน QR ด้านล่างด้วยแอปธนาคาร\n2. โอนจำนวนเท่ายอดด้านบน\n3. แนบรูปสลิปในห้องนี้ได้เลย',
        inline: false
      }
    )
    .setFooter({ text: 'Tamjai Shop • รอตรวจสลิปอัตโนมัติ' });

  const out = { embeds: [embed] };
  if (SHOP_QR_URL) {
    out.files = [new AttachmentBuilder(SHOP_QR_URL, { name: 'promptpay-qr.png' })];
    embed.setImage('attachment://promptpay-qr.png');
  }
  return out;
}

async function getTicketCategory(guild) {
  let parent = guild.channels.cache.find(
    c => c.type === ChannelType.GuildCategory && c.name === TICKET_CATEGORY_NAME
  );
  if (!parent) {
    parent = await guild.channels.create({ name: TICKET_CATEGORY_NAME, type: ChannelType.GuildCategory });
  }
  return parent;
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

  await message.reply({
    content: `✅ ได้รับยอด **${d.amountInSlip} บาท** แล้ว ออเดอร์ **${order.order_code}** พร้อมเริ่มงาน`,
    allowed_mentions: { parse: [] }
  }).catch(() => {});

  await message.channel.send(buildCredentialsPrompt(order.order_code)).catch(() => {});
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

// ออเดอร์แบบเหมาวัน: บวก Total Time ของรอบที่ชนะ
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
              const panel = buildCredentialsPrompt(order.order_code);
              await ch.send({
                content: `✅ รับชำระแล้ว ${pkg.price} บาท`,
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
    res.status(500).send('error');
  }
});

app.listen(Number(process.env.PORT || 3001), () => console.log('Health server ready'));

// --- [SETUP] โครงเซิร์ฟเวอร์ร้าน ---
const SERVER_LAYOUT = [
  {
    category: '🔒 ข้อมูลร้าน',
    channels: [
      { name: 'สถานะร้าน', locked: true, emoji: '🟢' },
      { name: 'สมาชิก', locked: true, emoji: '👥' },
      { name: 'กำลังฟาร์ม', locked: true, emoji: '💻' },
      { name: 'งานเสร็จแล้ว', locked: true, emoji: '🎖️' },
      { name: 'เปิดร้านมาแล้ว', locked: true, emoji: '🗓️' }
    ]
  },
  {
    category: '📣 ข้อมูลร้าน',
    channels: [
      { name: 'ยินดีต้อนรับ', emoji: '🎉' },
      { name: 'ประกาศ', locked: true, emoji: '📣' },
      { name: 'กฎเซิร์ฟเวอร์', locked: true, emoji: '✅' },
      { name: 'แนะนำเพื่อน', locked: true, emoji: '🎁' },
      { name: 'แจ้งลงงาน', locked: true, emoji: '🔔' },
      { name: 'แจ้งปิดงาน', locked: true, emoji: '🔔' },
      { name: 'รีวิวจากลูกค้าจริง', emoji: '⭐' },
      { name: 'รวมลิงก์', locked: true, emoji: '🌐' }
    ]
  },
  {
    category: '🏪 ระบบร้าน',
    channels: [
      { name: 'ยืนยันตัวตน', emoji: '✅' },
      { name: 'จ้างงาน', emoji: '💎' },
      { name: 'ติดต่อแอดมิน', emoji: '📩' }
    ]
  },
  {
    category: '💬 แชท & พูดคุย',
    channels: [
      { name: 'ห้องแชท', emoji: '💬' }
    ]
  }
];

async function setupServer(guild) {
  const created = [];
  const role = guild.roles.cache.find(r => r.name === CUSTOMER_ROLE_NAME);

  if (!role) {
    console.warn(`Role ${CUSTOMER_ROLE_NAME} not found - channels will be hidden from everyone`);
  }

  const baseOverwrites = (extra = []) => {
    const ow = [
      { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
      {
        id: client.user.id,
        allow: [
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.ManageChannels
        ]
      }
    ];
    if (role) {
      ow.push({
        id: role.id,
        allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory]
      });
    }
    return ow.concat(extra);
  };

  for (const group of SERVER_LAYOUT) {
    let parent = guild.channels.cache.find(
      c => c.type === ChannelType.GuildCategory && c.name === group.category
    );
    if (!parent) {
      parent = await guild.channels.create({
        name: group.category,
        type: ChannelType.GuildCategory,
        permissionOverwrites: baseOverwrites()
      });
      created.push(`category ${group.category}`);
    } else {
      await parent.permissionOverwrites.set(baseOverwrites()).catch(() => {});
    }

    for (const item of group.channels) {
      const name = typeof item === 'string' ? item : item.name;
      const locked = typeof item === 'object' && item.locked;

      const exists = guild.channels.cache.find(
        c => c.type === ChannelType.GuildText && c.parentId === parent.id &&
             (c.name === name || c.name.includes(name))
      );
      if (exists) continue;

      await guild.channels.create({
        name,
        type: ChannelType.GuildText,
        parent: parent.id,
        permissionOverwrites: baseOverwrites(
          locked && role
            ? [{ id: role.id, deny: [PermissionFlagsBits.SendMessages] }]
            : []
        )
      });
      created.push(`#${name}`);
    }
  }

  const ticketCat = guild.channels.cache.find(
    c => c.type === ChannelType.GuildCategory && c.name === TICKET_CATEGORY_NAME
  );
  if (ticketCat) await ticketCat.permissionOverwrites.set(baseOverwrites()).catch(() => {});

  console.log(`Server structure ready (${created.length} created)`);
  return created;
}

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

// [SETUP] ล้างเซิร์ฟเวอร์: ลบทุกห้องและหมวดหมู่ ยกเว้นห้องตั๋ว
async function deleteServer(guild) {
  const removed = [];
  const kept = [];
  const protectedCats = new Set([TICKET_CATEGORY_NAME]);

  const targets = guild.channels.cache.filter(c => {
    if (c.type === ChannelType.GuildText && c.name.startsWith('tj-')) {
      kept.push(c.name);
      return false;
    }
    if (c.type === ChannelType.GuildCategory && protectedCats.has(c.name)) {
      kept.push(c.name);
      return false;
    }
    if (c.type === ChannelType.GuildText || c.type === ChannelType.GuildCategory) {
      return true;
    }
    return false;
  });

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

// --- ลงทะเบียนคำสั่ง ---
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
              description: 'สร้างห้องต้อนรับพร้อมปุ่มรับยศลูกค้า'
            },
            {
              name: 'setup-shop',
              description: 'สร้างแผงหน้าร้าน Tamjai สำหรับจ้างงาน'
            },
            {
              name: 'setup-delete',
              description: 'ลบห้องและหมวดหมู่ทั้งหมด ยกเว้นห้องตั๋ว'
            },
            {
              name: 'setup-dticket',
              description: 'ลบห้องตั๋วทั้งหมด (tj-xxxx)'
            }
          ]
        }
      );
      console.log(`Successfully synced 5 commands for Guild: ${guildId}`);
    }
  } catch (error) {
    console.error('Failed to register commands:', error.message);
  }
}

client.once('ready', async () => {
  console.log(`Tamjai Bot ready as ${client.user.tag}`);
  await registerSlashCommands();
});

// --- ดักจับ Interaction ---
client.on('interactionCreate', async (interaction) => {
  try {
    // --- เปิดตั๋ว ---
    if (interaction.isButton() && interaction.customId === TICKET_OPEN_BUTTON_ID) {
      await interaction.deferReply({ ephemeral: true });
      const guild = interaction.guild;

      const open = await countOpenTickets(guild);
      if (open >= MAX_OPEN_TICKETS) {
        return interaction.editReply({
          content: `⏳ คิวเต็มแล้ว (${open}/${MAX_OPEN_TICKETS}) กรุณารอสักครู่ แล้วลองอีกครั้ง`
        });
      }

      const parent = await getTicketCategory(guild);
      const mine = guild.channels.cache.find(
        c => c.type === ChannelType.GuildText && c.parentId === parent.id &&
             c.name.startsWith('tj-') && c.permissionOverwrites.cache.has(interaction.user.id)
      );
      if (mine) {
        return interaction.editReply({ content: `ℹ️ คุณมีตั๋วเปิดอยู่แล้ว: <#${mine.id}>` });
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

      await ch.send({
        content: `<@${interaction.user.id}> ห้องออเดอร์ **${orderCode}**\nเลือกแพ็กเกจด้านล่างได้เลย`,
        components: [buildPackageMenu()],
        allowed_mentions: { users: [interaction.user.id] }
      });
      await ch.send({ components: [buildCloseRow()] });

      return interaction.editReply({ content: `✅ เปิดตั๋วแล้ว: <#${ch.id}>` });
    }

    // --- ปิดตั๋ว (แอดมินเท่านั้น) ---
    if (interaction.isButton() && interaction.customId === TICKET_CLOSE_BUTTON_ID) {
      const isAdmin = interaction.member.permissions.has(PermissionFlagsBits.ManageChannels);
      if (!isAdmin) {
        return interaction.reply({
          content: '⛔ เฉพาะแอดมินเท่านั้นที่ปิดตั๋วได้',
          ephemeral: true
        });
      }
      await interaction.reply({ content: '🔒 ปิดตั๋วแล้ว ห้องจะถูกลบใน 5 วินาที' });
      setTimeout(() => { interaction.channel.delete().catch(() => {}); }, 5000);
      return;
    }

    // --- ปุ่มยืนยันตัวตน ---
    if (interaction.isButton() && interaction.customId === VERIFY_BUTTON_ID) {
      await interaction.deferReply({ ephemeral: true });
      const guild = interaction.guild;
      const role = guild.roles.cache.find(r => r.name === CUSTOMER_ROLE_NAME);
      if (!role) {
        return interaction.editReply({ content: '⚠️ ระบบยังไม่พร้อม กรุณาติดต่อแอดมิน' });
      }
      if (interaction.member.roles.cache.has(role.id)) {
        return interaction.editReply({ content: '✅ คุณยืนยันตัวตนไปแล้ว ไปที่ห้องสั่งงานได้เลย' });
      }
      try {
        await interaction.member.roles.add(role);
      } catch (e) {
        console.error('Role add failed:', e.message);
        return interaction.editReply({ content: '⚠️ เพิ่มยศไม่สำเร็จ กรุณาแจ้งแอดมิน' });
      }
      console.log(`✅ ${interaction.user.tag} verified as ${CUSTOMER_ROLE_NAME}`);
      return interaction.editReply({ content: '✅ ยินดีต้อนรับ! ห้องสั่งงานเปิดให้คุณแล้ว ไปเลือกแพ็กเกจได้เลย' });
    }

    // --- เปิดฟอร์มกรอก USERNAME / PASSWORD ---
    if (interaction.isButton() && interaction.customId.startsWith('open_creds_')) {
      const orderCode = interaction.customId.replace('open_creds_', '');
      const modal = new ModalBuilder()
        .setCustomId(`creds_${orderCode}`)
        .setTitle('ข้อมูลบัญชีเกม')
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
        return interaction.reply({ content: '❌ ไม่พบออเดอร์นี้', ephemeral: true });
      }

      const { error } = await supabase.from('orders')
        .update({ game_id: gameId, game_password: gamePw })
        .eq('id', order.id);
      if (error) {
        console.error('Save credentials failed:', error.message);
        return interaction.reply({ content: '⚠️ บันทึกข้อมูลไม่สำเร็จ กรุณาแจ้งแอดมิน', ephemeral: true });
      }

      console.log(`🔐 Credentials saved for ${orderCode}`);
      await interaction.reply({ content: '✅ บันทึกข้อมูลเรียบร้อย', ephemeral: true });
      await interaction.channel.send({
        content: `👤 ลูกค้ากรอกข้อมูลเกมเรียบร้อย รอแอดมินตรวจสอบ ออเดอร์ **${orderCode}**`,
        components: [buildAdminReviewPanel(orderCode)]
      }).catch(() => {});
      return;
    }

    // --- แอดมินกดยืนยัน เริ่มงานได้ ---
    if (interaction.isButton() && interaction.customId.startsWith('order_confirm_')) {
      const isAdmin = interaction.member.permissions.has(PermissionFlagsBits.ManageChannels);
      if (!isAdmin) {
        return interaction.reply({ content: '⛔ เฉพาะแอดมินเท่านั้นที่กดยืนยันได้', ephemeral: true });
      }
      const orderCode = interaction.customId.replace('order_confirm_', '');
      const { data: order } = await supabase.from('orders')
        .select('id, order_code, status, package_name').eq('order_code', orderCode).maybeSingle();
      if (!order) {
        return interaction.reply({ content: '❌ ไม่พบออเดอร์นี้', ephemeral: true });
      }
      const { error } = await supabase.from('orders')
        .update({ status: 'active' }).eq('id', order.id);
      if (error) {
        console.error('Confirm order failed:', error.message);
        return interaction.reply({ content: '⚠️ ยืนยันไม่สำเร็จ', ephemeral: true });
      }
      await interaction.reply({ content: '✅ ยืนยันแล้ว', ephemeral: true });
      await interaction.channel.send(
        buildStartedPanel(orderCode, order.package_name || '')
      ).catch(() => {});
      return;
    }

    // --- แอดมินแจ้งข้อผิดพลาด Username/Password ---
    if (interaction.isButton() && interaction.customId.startsWith('order_problem_')) {
      const isAdmin = interaction.member.permissions.has(PermissionFlagsBits.ManageChannels);
      if (!isAdmin) {
        return interaction.reply({ content: '⛔ เฉพาะแอดมินเท่านั้นที่แจ้งข้อผิดพลาดได้', ephemeral: true });
      }
      const orderCode = interaction.customId.replace('order_problem_', '');
      const warn = new EmbedBuilder()
        .setColor('#FFFFFF')
        .setTitle('⚠️ ข้อมูลไม่ถูกต้อง')
        .setDescription(
          'Username หรือ Password ที่กรอกไม่ถูกต้อง\n' +
          'กรุณากดปุ่ม **กรอก USERNAME / PASSWORD** ด้านล่างเพื่อแก้ไขใหม่'
        )
        .setFooter({ text: `ออเดอร์ ${orderCode}` });
      await interaction.reply({ embeds: [warn] });
      return;
    }

    // --- ลูกค้าเลือกแพ็กเกจ ---
    if (interaction.isStringSelectMenu() && interaction.customId === 'select_tamjai_package') {
      await interaction.deferReply({ ephemeral: true });

      const selectedKey = interaction.values[0];
      const pkg = PACKAGES[selectedKey];
      if (!pkg) return interaction.editReply({ content: 'ไม่พบแพ็กเกจที่เลือก' });

      const channel = interaction.channel;

      const { data: defaultWorker } = await supabase
        .from('workers')
        .select('id, owner_id')
        .eq('active', true)
        .limit(1)
        .maybeSingle();

      const nameMatch = (channel.name || '').match(/tj-(\d{4})/i);
      const orderCode = nameMatch ? `TJ-${nameMatch[1]}` : `TJ-${Math.floor(1000 + Math.random() * 9000)}`;

      const { data: existing } = await supabase.from('orders')
        .select('id, order_code, status')
        .eq('channel_id', channel.id)
        .maybeSingle();

      if (existing && existing.status !== 'pending_payment') {
        return interaction.editReply({ content: 'ℹ️ ออเดอร์นี้ดำเนินการแล้ว' });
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

      if (existing) {
        const { error } = await supabase.from('orders').update(payload).eq('id', existing.id);
        if (error) {
          console.error('Order update error:', error.message);
          return interaction.editReply({ content: '❌ อัปเดตออเดอร์ไม่สำเร็จ' });
        }
      } else {
        const { error } = await supabase.from('orders').insert(payload).select('id').single();
        if (error) {
          console.error('Order insert error:', error.message);
          return interaction.editReply({ content: '❌ สร้างออเดอร์ไม่สำเร็จ' });
        }
      }

      await channel.send(buildPaymentCard(orderCode, pkg));
      return interaction.editReply({ content: '✅ เลือกแพ็กเกจแล้ว' });
    }

    // --- /setup-dticket ---
    if (interaction.isChatInputCommand() && interaction.commandName === 'setup-dticket') {
      const isAdmin = interaction.member.permissions.has(PermissionFlagsBits.ManageChannels);
      if (!isAdmin) {
        return interaction.reply({ content: '⛔ เฉพาะแอดมินเท่านั้นที่ลบตั๋วได้', ephemeral: true });
      }
      await interaction.deferReply({ ephemeral: true });
      const removed = await deleteAllTickets(interaction.guild);
      const list = removed.length ? removed.join('\n') : 'ไม่มีห้องตั๋วที่ต้องลบ';
      return interaction.editReply({ content: `🎟️ ลบห้องตั๋วเรียบร้อย (${removed.length})\n${list}` });
    }

    // --- /setup-delete ---
    if (interaction.isChatInputCommand() && interaction.commandName === 'setup-delete') {
      const isAdmin = interaction.member.permissions.has(PermissionFlagsBits.ManageChannels);
      if (!isAdmin) {
        return interaction.reply({ content: '⛔ เฉพาะแอดมินเท่านั้นที่ลบได้', ephemeral: true });
      }
      await interaction.deferReply({ ephemeral: true });
      const { removed, kept } = await deleteServer(interaction.guild);
      const removedText = removed.length ? removed.join('\n') : 'ไม่มีห้องที่ต้องลบ';
      const keptText = kept.length ? kept.join('\n') : '-';
      return interaction.editReply({
        content:
          `🗑️ ล้างเซิร์ฟเวอร์เรียบร้อย\n\n` +
          `✅ ลบแล้ว (${removed.length})\n${removedText}\n\n` +
          `💚 เก็บไว้ (${kept.length})\n${keptText}`
      });
    }

    // --- /setup-welcome ---
    if (interaction.isChatInputCommand() && interaction.commandName === 'setup-welcome') {
      await interaction.deferReply({ ephemeral: true });
      const guild = interaction.guild;
      const role = guild.roles.cache.find(r => r.name === CUSTOMER_ROLE_NAME);

      let ch = guild.channels.cache.find(c => c.type === ChannelType.GuildText && c.name === 'ยินดีต้อนรับ');
      if (!ch) {
        ch = await guild.channels.create({ name: 'ยินดีต้อนรับ', type: ChannelType.GuildText });
      }

      const everyone = guild.roles.everyone;
      await ch.permissionOverwrites.edit(everyone, { ViewChannel: true }).catch(() => {});
      await ch.permissionOverwrites.edit(client.user.id, {
        ViewChannel: true, SendMessages: true, ManageChannels: true
      }).catch(() => {});
      if (role) {
        await ch.permissionOverwrites.edit(role, { ViewChannel: false }).catch(() => {});
      }

      const old = await ch.messages.fetch({ limit: 50 }).catch(() => null);
      if (old) {
        for (const m of old.filter(m => m.author.id === client.user.id && m.components.length > 0)) {
          await m.delete().catch(() => {});
        }
      }

      await ch.send(buildVerifyPanel());
      const note = role ? 'ok' : `⚠️ ยังไม่พบยศชื่อ ${CUSTOMER_ROLE_NAME} กรุณาสร้างยศก่อน`;
      return interaction.editReply({ content: `✅ สร้างห้องต้อนรับและปุ่มเรียบร้อย (${note})` });
    }

    // --- /setup-server ---
    if (interaction.isChatInputCommand() && interaction.commandName === 'setup-server') {
      await interaction.deferReply({ ephemeral: true });
      const created = await setupServer(interaction.guild);
      const summary = created.length ? created.join('\n') : 'มีอยู่ครบแล้ว ไม่มีอะไรต้องสร้างเพิ่ม';
      return interaction.editReply({ content: `✅ ตรวจโครงเซิร์ฟเวอร์เรียบร้อย\n${summary}` });
    }

    // --- /setup-shop ---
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

      await interaction.reply({ content: 'สร้างแผงหน้าร้านเรียบร้อยแล้ว!', ephemeral: true });
      await interaction.channel.send({ embeds: [shopEmbed] });
      return interaction.channel.send(buildOpenTicketPanel());
    }

  } catch (err) {
    console.error('Interaction error:', err);
    if (interaction.deferred && !interaction.replied) {
      await interaction.editReply({ content: 'เกิดข้อผิดพลาดในการประมวลผล กรุณาลองอีกครั้ง' }).catch(() => {});
    } else if (!interaction.replied && !interaction.deferred) {
      await interaction.reply({ content: 'เกิดข้อผิดพลาดในการประมวลผล', ephemeral: true }).catch(() => {});
    }
  }
});

// --- ดักอ่านรีพอร์ตผลแมตช์ ---
client.on('messageCreate', async (message) => {
  try {
    if (message.author?.bot && !message.webhookId) return;

    // [SLIP] ลูกค้าแนบสลิปในห้องออเดอร์ -> ตรวจอัตโนมัติ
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
