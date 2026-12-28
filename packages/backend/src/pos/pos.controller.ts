import { ParseUUIDPipe, Controller, UseInterceptors, Get, Post, Put, Body, Param, Query, Req, Patch, Delete } from "@nestjs/common";
import { PosService } from './pos.service';
import {
  CreatePosOrderDto,
  CreateProductCategoryDto,
  CreateProductDto,
  InventoryAdjustmentBodyDto,
  PosQuickSaleDto,
  PosQuoteDto,
  PosSettingsDto,
  UpdateProductDto,
} from './dto/pos.dto';
import { ProductService } from './product.service';
import { ApiTags, ApiOperation, ApiBearerAuth } from '@nestjs/swagger';
import { Roles, SALON_TEAM, SALON_MANAGERS } from "../auth/decorators/roles.decorator";
import { ScrubSecretsInterceptor } from "../appointments/appointment-response";

@ApiTags('POS')
@ApiBearerAuth()
@Controller('pos')
// Nothing from the till carries the salon's keys or channel tokens.
@UseInterceptors(ScrubSecretsInterceptor)
export class PosController {
  constructor(
    private readonly posService: PosService,
    private readonly productService: ProductService,
  ) {}

  @Get('dashboard')
  @ApiOperation({ summary: 'Get POS dashboard data' })
  @Roles(...SALON_TEAM)
  async getDashboard(
    @Req() req: any,
    @Query('date') date?: string,
  ) {
    // Staff: only their own sales (PosService.staffScope).
    return this.posService.getDashboard(req.user.tenantId, date, { id: req.user.id, role: req.user.role });
  }

  @Get('services')
  @ApiOperation({ summary: 'Get services available for POS' })
  @Roles(...SALON_TEAM)
  async getServices(@Req() req: any) {
    const tenantId = req.user.tenantId;
    return this.posService.getServices(tenantId);
  }

  @Get('clients')
  @ApiOperation({ summary: 'Get clients for POS' })
  @Roles(...SALON_TEAM)
  async getClients(
    @Req() req: any,
    @Query('search') search?: string,
  ) {
    // Staff: only with a search of two characters or more, and the clients
    // who are not theirs reduced to name and masked phone (PosService.getClients).
    return this.posService.getClients(req.user.tenantId, search, { id: req.user.id, role: req.user.role });
  }

  /** The till's settings; staff read them too, to know their discount limit. */
  @Get('settings')
  @ApiOperation({ summary: 'Get POS settings (staff discount limit)' })
  @Roles(...SALON_TEAM)
  async getSettings(@Req() req: any) {
    return this.posService.getSettings(req.user.tenantId);
  }

  /** How far staff may discount at the till: the owner and managers decide. */
  @Put('settings')
  @ApiOperation({ summary: 'Update POS settings (staff discount limit)' })
  @Roles(...SALON_MANAGERS)
  async updateSettings(@Req() req: any, @Body() body: PosSettingsDto) {
    return this.posService.updateSettings(req.user.tenantId, body);
  }

  /** The ticket priced by the server, in money (tax included): what the checkout will charge. */
  @Post('quote')
  @ApiOperation({ summary: 'Price a POS ticket without charging it' })
  @Roles(...SALON_TEAM)
  async quote(@Req() req: any, @Body() dto: PosQuoteDto) {
    return this.posService.quote({ ...dto, tenantId: req.user.tenantId, actor: { id: req.user.id, role: req.user.role } });
  }

  /** Products the till sells: active, priced with tax, with their stock. */
  @Get('sale-products')
  @ApiOperation({ summary: 'Products available at the till' })
  @Roles(...SALON_TEAM)
  async saleProducts(@Req() req: any, @Query('search') search?: string) {
    return this.posService.getSaleProducts(req.user.tenantId, search?.slice(0, 100));
  }

  /** The ticket of a sale (receipt): staff only theirs. */
  @Get('sales/:id/receipt')
  @ApiOperation({ summary: 'Receipt of a POS sale' })
  @Roles(...SALON_TEAM)
  async receipt(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.posService.getReceipt(req.user.tenantId, id, { id: req.user.id, role: req.user.role });
  }

  /**
   * Whether the sale sent with this id (its `saleId`) was recorded: the
   * till asks when an answer was lost and the ticket is no longer the same.
   */
  @Get('sales/by-request/:requestId')
  @ApiOperation({ summary: 'The sale recorded for a request id, or null' })
  @Roles(...SALON_TEAM)
  async saleOfRequest(@Req() req: any, @Param('requestId', ParseUUIDPipe) requestId: string) {
    return { sale: await this.posService.saleOfRequest(req.user.tenantId, requestId, req.user) };
  }

  @Post('checkout')
  @ApiOperation({ summary: 'Process POS checkout' })
  @Roles(...SALON_TEAM)
  async checkout(
    @Req() req: any,
    @Body() dto: CreatePosOrderDto,
  ) {
    // Tenant and actor from the JWT token, never from the body.
    const checkoutData = {
      ...dto,
      tenantId: req.user.tenantId,
      actor: { id: req.user.id, role: req.user.role },
    };
    return this.posService.processCheckout(checkoutData);
  }

  @Post('quick-sale')
  @ApiOperation({ summary: 'Process a quick sale' })
  @Roles(...SALON_TEAM)
  async quickSale(
    @Req() req: any,
    @Body() body: PosQuickSaleDto,
  ) {
    const tenantId = req.user.tenantId;
    return this.posService.quickSale(tenantId, body.serviceId, body.paymentMethod, body.clientId, {
      saleId: body.saleId,
      professionalId: body.professionalId,
      actor: { id: req.user.id, role: req.user.role },
    });
  }

  @Get('order/:id')
  @ApiOperation({ summary: 'Get order/receipt details' })
  @Roles(...SALON_TEAM)
  async getOrder(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.posService.getOrder(req.user.tenantId, id, { id: req.user.id, role: req.user.role });
  }

  @Get('report/daily')
  @ApiOperation({ summary: 'Get daily sales report' })
  @Roles(...SALON_TEAM)
  async getDailyReport(
    @Req() req: any,
    @Query('date') date: string,
  ) {
    // Staff: only their own sales (PosService.staffScope).
    return this.posService.getDailyReport(req.user.tenantId, date, { id: req.user.id, role: req.user.role });
  }

  // ============ PRODUCTS ============

  // The catalogue with its cost price: managers (the staff till reads
  // /pos/sale-products, without it).
  @Get('products')
  @ApiOperation({ summary: 'Get all products' })
  @Roles(...SALON_MANAGERS)
  async getProducts(
    @Req() req: any,
    @Query('category') category?: string,
    @Query('search') search?: string,
    @Query('lowStock') lowStock?: string,
  ) {
    const tenantId = req.user.tenantId;
    return this.productService.getProducts(tenantId, { category, search, lowStock: lowStock === 'true' });
  }

  // Before 'products/:id': declared after it, 'categories' matched ':id'
  // first and ParseUUIDPipe answered 400.
  @Get('products/categories')
  @ApiOperation({ summary: 'Get product categories' })
  @Roles(...SALON_TEAM)
  async getProductCategories(@Req() req: any) {
    const tenantId = req.user.tenantId;
    return this.productService.getCategories(tenantId);
  }

  @Get('products/:id')
  @ApiOperation({ summary: 'Get a single product' })
  @Roles(...SALON_MANAGERS)
  async getProduct(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.productService.getProduct(req.user.tenantId, id);
  }

  @Post('products')
  @ApiOperation({ summary: 'Create a new product' })
  @Roles(...SALON_MANAGERS)
  async createProduct(
    @Req() req: any,
    @Body() body: CreateProductDto,
  ) {
    const tenantId = req.user.tenantId;
    return this.productService.createProduct(tenantId, body);
  }

  @Patch('products/:id')
  @ApiOperation({ summary: 'Update a product' })
  @Roles(...SALON_MANAGERS)
  async updateProduct(
    @Req() req: any,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: UpdateProductDto,
  ) {
    return this.productService.updateProduct(req.user.tenantId, id, body);
  }

  @Delete('products/:id')
  @ApiOperation({ summary: 'Delete a product' })
  @Roles(...SALON_MANAGERS)
  async deleteProduct(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.productService.deleteProduct(req.user.tenantId, id);
  }

  @Post('products/categories')
  @ApiOperation({ summary: 'Create product category' })
  @Roles(...SALON_MANAGERS)
  async createProductCategory(
    @Req() req: any,
    @Body() body: CreateProductCategoryDto,
  ) {
    const tenantId = req.user.tenantId;
    return this.productService.createCategory(tenantId, body);
  }

  // ============ INVENTORY ============

  // The stock movements log: managers (no staff screen reads it).
  @Get('inventory')
  @ApiOperation({ summary: 'Get inventory transactions' })
  @Roles(...SALON_MANAGERS)
  async getInventoryTransactions(
    @Req() req: any,
    @Query('productId') productId?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
  ) {
    const tenantId = req.user.tenantId;
    return this.productService.getInventoryTransactions(tenantId, productId);
  }

  @Post('inventory/adjust')
  @ApiOperation({ summary: 'Adjust inventory' })
  @Roles(...SALON_MANAGERS)
  async adjustInventory(
    @Req() req: any,
    @Body() body: InventoryAdjustmentBodyDto,
  ) {
    const tenantId = req.user.tenantId;
    return this.productService.adjustInventory({
      tenantId,
      productId: body.productId,
      type: body.type,
      quantity: body.quantity,
      reason: body.reason,
    });
  }

  // ============ ORDERS ============
  // The old order model (nothing writes it any more), with clients' contact
  // details: managers only, no screen reads it.

  @Get('orders')
  @ApiOperation({ summary: 'Get orders' })
  @Roles(...SALON_MANAGERS)
  async getOrders(
    @Req() req: any,
    @Query('status') status?: string,
    @Query('clientId') clientId?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
  ) {
    const tenantId = req.user.tenantId;
    return this.productService.getOrders(tenantId, { status, clientId, startDate, endDate });
  }

  @Get('orders/:id')
  @ApiOperation({ summary: 'Get order details' })
  @Roles(...SALON_MANAGERS)
  async getOrderDetails(@Req() req: any, @Param('id', ParseUUIDPipe) id: string) {
    return this.productService.getOrder(req.user.tenantId, id);
  }
}
