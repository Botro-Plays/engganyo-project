import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';

import { PrismaService } from '../../database/prisma.service';

export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024;
const ID_RE = /^[a-z0-9]{20,40}$/;

const safeName = (name: string): string => {
  const base = name.replace(/[\u0000-\u001f\u007f\/]/g, '_').trim().slice(0, 120);
  return base || 'file';
};

@Injectable()
export class TelegramAttachmentService {
  constructor(private readonly prisma: PrismaService) {}

  async create(
    adminUserId: string,
    file: { originalname?: string; mimetype?: string; buffer?: Buffer; size?: number } | undefined,
  ) {
    if (!file?.buffer?.length) throw new BadRequestException('No file uploaded');
    if (file.buffer.length > MAX_ATTACHMENT_BYTES)
      throw new BadRequestException('File is larger than 20 MB');
    const row = await this.prisma.telegramAnnouncementFile.create({
      data: {
        filename: safeName(file.originalname ?? 'file'),
        mimeType: (file.mimetype ?? 'application/octet-stream').slice(0, 120),
        size: file.buffer.length,
        data: file.buffer,
        createdById: adminUserId,
      },
      select: { id: true, filename: true, mimeType: true, size: true },
    });
    return { attachmentId: row.id, filename: row.filename, mimeType: row.mimeType, size: row.size };
  }

  async getForBot(id: string) {
    if (!ID_RE.test(id)) throw new BadRequestException('Invalid attachment id');
    const row = await this.prisma.telegramAnnouncementFile.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Attachment not found');
    return {
      attachmentId: row.id,
      filename: row.filename,
      mimeType: row.mimeType,
      size: row.size,
      dataBase64: Buffer.from(row.data).toString('base64'),
    };
  }

  async exists(id: string): Promise<boolean> {
    if (!ID_RE.test(id)) return false;
    return (
      (await this.prisma.telegramAnnouncementFile.count({ where: { id } })) > 0
    );
  }
}
