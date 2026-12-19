import { IsInt, IsOptional, Min } from 'class-validator';

export class UpdateListingDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  unitPrice?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  quantity?: number;
}
