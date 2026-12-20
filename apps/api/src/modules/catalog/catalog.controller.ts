import { IsDecimalLike } from '../../common/validators';
import { Body, Controller, Delete, Get, Header, Param, ParseUUIDPipe, Patch, Post, Query, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiTags, PartialType } from '@nestjs/swagger';
import type { Response } from 'express';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsEnum, IsNumberString, IsObject, IsOptional, IsString, IsUUID, ValidateNested, IsNumber } from 'class-validator';
import { ProductStatus, ProductType } from '@prisma/client';
import { CatalogService } from './catalog.service';
import { AuthUser, CurrentUser, RequirePermissions, can } from '../../common/auth/decorators';
import { PageQuery, pageArgs, paged } from '../../common/pagination';
import { PrismaService } from '../../common/prisma.service';
import { slugify } from './catalog.service';

class UnitConvDto { @IsUUID() unitId: string; @IsDecimalLike() conversionFactor: number | string; @IsOptional() @IsString() barcode?: string; @IsOptional() @IsBoolean() isSellable?: boolean; @IsOptional() @IsBoolean() isPurchasable?: boolean; @IsOptional() @IsBoolean() isDefaultSales?: boolean; @IsOptional() @IsBoolean() isDefaultPurchase?: boolean }
class BundleCompDto { @IsUUID() componentVariantId: string; @IsDecimalLike() quantity: number | string }
class VariantDto {
  @IsOptional() @IsUUID() id?: string; @IsString() sku: string; @IsOptional() @IsString() barcode?: string | null; @IsOptional() @IsString() name?: string;
  @IsOptional() @IsObject() options?: Record<string, string>; @IsOptional() @IsBoolean() isDefault?: boolean;
  @IsDecimalLike() wholesalePrice: number | string; @IsOptional() @IsDecimalLike() msrp?: number | string; @IsOptional() @IsDecimalLike() standardCost?: number | string; @IsOptional() @IsDecimalLike() minOrderQty?: number | string;
  @IsOptional() @IsDecimalLike() orderMultiple?: number | string; @IsOptional() @IsDecimalLike() minStockLevel?: number | string; @IsOptional() @IsDecimalLike() reorderQty?: number | string; @IsOptional() @IsDecimalLike() weightKg?: number | string;
  @IsOptional() @IsBoolean() isActive?: boolean;
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => UnitConvDto) units?: UnitConvDto[];
  @IsOptional() @IsArray() @ValidateNested({ each: true }) @Type(() => BundleCompDto) bundleComponents?: BundleCompDto[];
}
class ProductDto {
  @IsString() name: string; @IsOptional() @IsString() slug?: string; @IsOptional() @IsString() description?: string; @IsOptional() @IsString() shortDescription?: string;
  @IsOptional() @IsEnum(ProductType) type?: ProductType; @IsOptional() @IsEnum(ProductStatus) status?: ProductStatus;
  @IsOptional() @IsUUID() categoryId?: string | null; @IsOptional() @IsUUID() brandId?: string | null; @IsUUID() baseUnitId: string;
  @IsOptional() @IsBoolean() taxable?: boolean; @IsOptional() @IsBoolean() trackBatches?: boolean; @IsOptional() @IsBoolean() trackExpiry?: boolean; @IsOptional() @IsBoolean() isVisibleOnline?: boolean;
  @IsOptional() @IsObject() attributes?: Record<string, string[]>;
  @IsArray() @ValidateNested({ each: true }) @Type(() => VariantDto) variants: VariantDto[];
}
class ProductUpdateDto extends PartialType(ProductDto) {}
class ProductQuery extends PageQuery { @IsOptional() @IsUUID() categoryId?: string; @IsOptional() @IsUUID() brandId?: string; @IsOptional() @IsEnum(ProductStatus) status?: ProductStatus }
class NamedDto { @IsString() name: string; @IsOptional() @IsUUID() parentId?: string; @IsOptional() @IsString() description?: string; @IsOptional() @IsNumber() sortOrder?: number }
class CategoryUpdateDto extends PartialType(NamedDto) { @IsOptional() @IsBoolean() isActive?: boolean }
class UnitDto { @IsString() code: string; @IsString() name: string }
class ImageDto { @IsUUID() fileId: string; @IsOptional() @IsUUID() variantId?: string; @IsOptional() @IsString() altText?: string; @IsOptional() @IsNumber() sortOrder?: number }

const stripCost = (p: any) => ({ ...p, variants: p.variants?.map((v: any) => ({ ...v, standardCost: undefined, balances: v.balances?.map((b: any) => ({ ...b, averageCost: undefined, totalValue: undefined })) })) });

@ApiTags('Catalog') @ApiBearerAuth()
@Controller()
export class CatalogController {
  constructor(private readonly svc: CatalogService, private readonly prisma: PrismaService) {}

  @Get('products') @RequirePermissions('product.view')
  async list(@Query() q: ProductQuery, @CurrentUser() u: AuthUser) {
    const r = await this.svc.list({ ...q, ...pageArgs(q) });
    return paged(can(u, 'product.view_cost') ? r.data : r.data.map(stripCost), r.total, q);
  }
  @Get('products/export.csv') @RequirePermissions('product.import') @Header('Content-Type', 'text/csv') @Header('Content-Disposition', 'attachment; filename="products.csv"')
  export() { return this.svc.exportCsv(); }
  @Get('products/import-template.csv') @RequirePermissions('product.import') @Header('Content-Type', 'text/csv')
  template() { return CatalogService.CSV_COLUMNS.join(',') + '\nWidget 10mm,WID-10,,,"Hardware",Acme,EA,1.25,1.99,0.80,12,100,500,0.05,ACTIVE,Zinc widget,12,,960\n'; }
  @Post('products/import') @RequirePermissions('product.import') @ApiConsumes('multipart/form-data') @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024 } }))
  import(@UploadedFile() file: Express.Multer.File, @Query('dryRun') dryRun: string, @CurrentUser() u: AuthUser) { return this.svc.importCsv(u.id, file.buffer.toString('utf8'), dryRun === 'true'); }
  @Get('products/barcode/:code') @RequirePermissions('product.view')
  lookup(@Param('code') code: string) { return this.svc.lookupBarcode(code); }
  @Get('barcodes/:text.png') @RequirePermissions('product.view')
  async barcode(@Param('text') text: string, @Query('type') type: 'ean13' | 'code128', @Res() res: Response) { res.type('png').send(await this.svc.barcodePng(text, type)); }
  @Get('products/:id') @RequirePermissions('product.view')
  async get(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) { const p = await this.svc.get(id); return can(u, 'product.view_cost') ? p : stripCost(p); }
  @Post('products') @RequirePermissions('product.create')
  create(@Body() b: ProductDto, @CurrentUser() u: AuthUser) { return this.svc.create(u.id, b); }
  @Patch('products/:id') @RequirePermissions('product.update')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() b: ProductUpdateDto, @CurrentUser() u: AuthUser) { return this.svc.update(u.id, id, b); }
  @Post('products/:id/archive') @RequirePermissions('product.archive')
  archive(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) { return this.svc.archive(u.id, id); }
  @Post('variants/:id/barcode') @RequirePermissions('product.update')
  genBarcode(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) { return this.svc.generateBarcode(u.id, id); }
  @Post('products/:id/images') @RequirePermissions('product.update')
  addImage(@Param('id', ParseUUIDPipe) id: string, @Body() b: ImageDto) { return this.prisma.productImage.create({ data: { productId: id, ...b } }); }
  @Delete('products/:id/images/:imageId') @RequirePermissions('product.update')
  delImage(@Param('id', ParseUUIDPipe) id: string, @Param('imageId', ParseUUIDPipe) imageId: string) { return this.prisma.productImage.deleteMany({ where: { id: imageId, productId: id } }); }

  // categories / brands / units
  @Get('categories') @RequirePermissions('product.view')
  categories() { return this.prisma.category.findMany({ where: { deletedAt: null }, orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }], include: { _count: { select: { products: true } } } }); }
  @Post('categories') @RequirePermissions('product.create')
  createCategory(@Body() b: NamedDto) { return this.prisma.category.create({ data: { name: b.name, slug: slugify(b.name), parentId: b.parentId, description: b.description, sortOrder: b.sortOrder ?? 0 } }); }
  @Patch('categories/:id') @RequirePermissions('product.update')
  updateCategory(@Param('id', ParseUUIDPipe) id: string, @Body() b: CategoryUpdateDto) { return this.prisma.category.update({ where: { id }, data: b }); }
  @Delete('categories/:id') @RequirePermissions('product.archive')
  deleteCategory(@Param('id', ParseUUIDPipe) id: string) { return this.prisma.category.update({ where: { id }, data: { deletedAt: new Date(), isActive: false } }); }
  @Get('brands') @RequirePermissions('product.view')
  brands() { return this.prisma.brand.findMany({ where: { deletedAt: null }, orderBy: { name: 'asc' } }); }
  @Post('brands') @RequirePermissions('product.create')
  createBrand(@Body() b: NamedDto) { return this.prisma.brand.create({ data: { name: b.name, slug: slugify(b.name) } }); }
  @Get('units') @RequirePermissions('product.view')
  units() { return this.prisma.unitOfMeasure.findMany({ orderBy: { code: 'asc' } }); }
  @Post('units') @RequirePermissions('product.create')
  createUnit(@Body() b: UnitDto) { return this.prisma.unitOfMeasure.create({ data: { code: b.code.toUpperCase(), name: b.name } }); }
}
