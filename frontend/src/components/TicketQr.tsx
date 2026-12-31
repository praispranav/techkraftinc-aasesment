import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import type { Catalog, Order } from '../api/types';
import { eventDate } from '../lib/format';

type Item = Order['items'][number];

const WIDTH = 600;
const QR_SIZE = 360;

// Only ids go in the code: no phone number or other personal data.
const payload = (order: Order, item: Item) => `ROUNDSTAGE:${order.id}:${item.ticketId}`;

/** Draws one whole ticket as an image, so the download is readable on its own. */
async function drawTicket(event: Catalog['event'], order: Order, item: Item, reference: string) {
  const qr = document.createElement('canvas');
  await QRCode.toCanvas(qr, payload(order, item), { width: QR_SIZE, margin: 1 });

  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = 290 + QR_SIZE;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#17161c';
  ctx.textAlign = 'center';
  const write = (text: string, y: number, font: string) => {
    ctx.font = `${font} system-ui, sans-serif`;
    ctx.fillText(text, WIDTH / 2, y, WIDTH - 40);
  };
  write(event.name, 60, 'bold 34px');
  write(eventDate(event), 100, '22px');
  write(event.venue, 132, '22px');
  ctx.drawImage(qr, (WIDTH - QR_SIZE) / 2, 155);
  write(item.label, 155 + QR_SIZE + 55, 'bold 36px');
  write(`Booking ${reference}`, 155 + QR_SIZE + 100, '22px');
  return canvas.toDataURL('image/png');
}

function Ticket({ event, order, item }: { event: Catalog['event']; order: Order; item: Item }) {
  const reference = order.id.slice(0, 8).toUpperCase();
  const [qr, setQr] = useState('');

  useEffect(() => {
    void QRCode.toDataURL(payload(order, item), { width: QR_SIZE, margin: 1 }).then(setQr);
  }, [order.id, item.ticketId]);

  async function download() {
    const link = document.createElement('a');
    link.href = await drawTicket(event, order, item, reference);
    link.download = `ticket-${reference}-${item.label.replaceAll(' ', '-')}.png`;
    link.click();
  }

  return (
    <li>
      <strong>{item.label}</strong>
      {qr && <img src={qr} alt={`QR code for ${item.label}, booking ${reference}`} width={150} height={150} />}
      <button className="secondary" onClick={() => void download()} aria-label={`Download ${item.label}`}>
        Download
      </button>
    </li>
  );
}

/** One QR code per ticket, so each person in a group can carry their own. */
export function TicketQr({ event, order }: { event: Catalog['event']; order: Order }) {
  return (
    <ul className="ticket-qrs">
      {order.items.map((item) => <Ticket key={item.ticketId} event={event} order={order} item={item} />)}
    </ul>
  );
}
