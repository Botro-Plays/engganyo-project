import { IsString, IsNotEmpty, IsIn, IsOptional, IsObject, IsUrl, MaxLength } from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class SendAnnouncementDto {
  @ApiProperty({ example: 'Scheduled Maintenance Tonight' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  subject!: string;

  @ApiProperty({ example: 'Scheduled Maintenance' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  title!: string;

  @ApiProperty({ example: '<p>We will be performing maintenance...</p>' })
  @IsString()
  @IsNotEmpty()
  bodyHtml!: string;

  @ApiProperty({ enum: ['ALL_ACTIVE', 'DIGEST_ENABLED'] })
  @IsIn(['ALL_ACTIVE', 'DIGEST_ENABLED'])
  recipientType!: 'ALL_ACTIVE' | 'DIGEST_ENABLED';

  @ApiPropertyOptional({ enum: ['blue', 'amber', 'rose'] })
  @IsOptional()
  @IsIn(['blue', 'amber', 'rose'])
  theme?: 'blue' | 'amber' | 'rose';

  @ApiPropertyOptional({ example: 'Learn more' })
  @IsOptional()
  @IsString()
  @MaxLength(40)
  ctaLabel?: string;

  @ApiPropertyOptional({ example: 'https://engganyo.com/maintenance' })
  @IsOptional()
  @IsUrl({ protocols: ['https', 'http'], require_protocol: true, require_tld: false })
  @MaxLength(2000)
  ctaUrl?: string;

  @ApiPropertyOptional({ description: 'Key-value pairs to replace {{placeholder}} in subject, title, bodyHtml' })
  @IsOptional()
  @IsObject()
  templateValues?: Record<string, string>;
}
