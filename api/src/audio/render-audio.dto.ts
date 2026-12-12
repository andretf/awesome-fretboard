import { IsOptional, IsString, MaxLength } from 'class-validator';

export class UploadScoreDto {
  @IsOptional()
  @IsString()
  @MaxLength(500_000)
  alphaTex?: string;
}
