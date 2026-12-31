import { 
  Controller, 
  Get, 
  Post, 
  Put, 
  Delete, 
  Body, 
  Param, 
  Query,
  UseGuards,
  UseInterceptors,
  ParseUUIDPipe,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth, ApiQuery } from '@nestjs/swagger';
import { AppointmentServicesService } from './appointment-services.service';
import { AppointmentsService } from './appointments.service';
import { 
  CreateAppointmentServiceDto, 
  UpdateAppointmentServiceDto, 
  AppointmentServiceFiltersDto,
  AppointmentServiceStatus,
  MoveVisitServiceDto,
} from './dto/appointment-services.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { Roles, SALON_TEAM } from "../auth/decorators/roles.decorator";
import { CurrentUser } from "../auth/decorators/current-user.decorator";
import { ScrubSecretsInterceptor } from "./appointment-response";

@ApiTags('Appointment Services')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
// Its rows include the appointment's client whole: password hash and all.
@UseInterceptors(ScrubSecretsInterceptor)
// Every route passes the caller on: a professional (role staff) sees and acts
// on their own service rows only (AppointmentServicesService.visibleRows; the
// visit moves check the same through AppointmentsService.staffVisitCheck).
@Controller('appointment-services')
export class AppointmentServicesController {
  constructor(
    private readonly appointmentServicesService: AppointmentServicesService,
    private readonly appointmentsService: AppointmentsService,
  ) {}

  @Put(':id/move')
  @ApiOperation({ summary: 'Drag one service of a multi-service appointment: the whole visit, or only this service' })
  @ApiResponse({ status: 409, description: 'The new slot is not free, or the client would be in two services at once' })
  @Roles(...SALON_TEAM)
  move(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: MoveVisitServiceDto,
    @CurrentUser() user: { id: string; role: string; tenantId: string },
  ) {
    return this.appointmentsService.moveVisitService(user, id, {
      scope: dto.scope,
      minutesDelta: dto.minutesDelta,
      professionalId: dto.professionalId,
      notifyClient: dto.notifyClient,
      allowOutsideHours: dto.allowOutsideHours,
    });
  }

  @Post()
  @ApiOperation({ summary: 'Create a new appointment service' })
  @ApiResponse({ status: 201, description: 'Appointment service created successfully' })
  @ApiResponse({ status: 404, description: 'Appointment or Service not found' })
  @Roles(...SALON_TEAM)
  create(
    @Body() createDto: CreateAppointmentServiceDto,
    @CurrentUser() user: { id: string; role: string; tenantId: string },
  ) {
    return this.appointmentServicesService.create(createDto, user);
  }

  @Get()
  @ApiOperation({ summary: 'Get all appointment services with optional filters' })
  @ApiResponse({ status: 200, description: 'List of appointment services' })
  @Roles(...SALON_TEAM)
  findAll(
    @Query() filters: AppointmentServiceFiltersDto,
    @CurrentUser() user: { id: string; role: string; tenantId: string },
  ) {
    return this.appointmentServicesService.findAll(filters, user);
  }

  @Get('appointment/:appointmentId')
  @ApiOperation({ summary: 'Get all services for a specific appointment' })
  @ApiResponse({ status: 200, description: 'List of appointment services for the appointment' })
  @Roles(...SALON_TEAM)
  findByAppointment(
    @Param('appointmentId', ParseUUIDPipe) appointmentId: string,
    @CurrentUser() user: { id: string; role: string; tenantId: string },
  ) {
    return this.appointmentServicesService.findByAppointment(appointmentId, user);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a specific appointment service by ID' })
  @ApiResponse({ status: 200, description: 'Appointment service details' })
  @ApiResponse({ status: 404, description: 'Appointment service not found' })
  @Roles(...SALON_TEAM)
  findOne(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: { id: string; role: string; tenantId: string },
  ) {
    return this.appointmentServicesService.findOne(id, user);
  }

  @Put(':id')
  @ApiOperation({ summary: 'Update an appointment service' })
  @ApiResponse({ status: 200, description: 'Appointment service updated successfully' })
  @ApiResponse({ status: 404, description: 'Appointment service not found' })
  @Roles(...SALON_TEAM)
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() updateDto: UpdateAppointmentServiceDto,
    @CurrentUser() user: { id: string; role: string; tenantId: string },
  ) {
    return this.appointmentServicesService.update(id, updateDto, user);
  }

  @Delete(':id')
  @ApiOperation({ summary: 'Delete an appointment service' })
  @ApiResponse({ status: 200, description: 'Appointment service deleted successfully' })
  @ApiResponse({ status: 404, description: 'Appointment service not found' })
  @Roles(...SALON_TEAM)
  remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: { id: string; role: string; tenantId: string },
  ) {
    return this.appointmentServicesService.remove(id, user);
  }

  @Post(':id/start')
  @ApiOperation({ summary: 'Start an appointment service (mark as active)' })
  @ApiResponse({ status: 200, description: 'Service started' })
  @ApiResponse({ status: 404, description: 'Appointment service not found' })
  @Roles(...SALON_TEAM)
  startService(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: { id: string; role: string; tenantId: string },
  ) {
    return this.appointmentServicesService.startService(id, user);
  }

  @Post(':id/complete')
  @ApiOperation({ summary: 'Complete an appointment service' })
  @ApiResponse({ status: 200, description: 'Service completed' })
  @ApiResponse({ status: 404, description: 'Appointment service not found' })
  @Roles(...SALON_TEAM)
  completeService(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: { id: string; role: string; tenantId: string },
  ) {
    return this.appointmentServicesService.completeService(id, user);
  }

  @Post(':id/cancel')
  @ApiOperation({ summary: 'Cancel an appointment service' })
  @ApiResponse({ status: 200, description: 'Service cancelled' })
  @ApiResponse({ status: 404, description: 'Appointment service not found' })
  @Roles(...SALON_TEAM)
  cancelService(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: { id: string; role: string; tenantId: string },
  ) {
    return this.appointmentServicesService.cancelService(id, user);
  }

  @Post('bulk/:appointmentId')
  @ApiOperation({ summary: 'Create multiple appointment services for an appointment' })
  @ApiResponse({ status: 201, description: 'Appointment services created successfully' })
  @ApiResponse({ status: 404, description: 'Appointment not found' })
  @Roles(...SALON_TEAM)
  bulkCreate(
    @Param('appointmentId', ParseUUIDPipe) appointmentId: string,
    @Body() services: CreateAppointmentServiceDto[],
    @CurrentUser() user: { id: string; role: string; tenantId: string },
  ) {
    return this.appointmentServicesService.bulkCreate(appointmentId, services, user);
  }

  @Get('processing/:appointmentId')
  @ApiOperation({ summary: 'Get services with processing time for an appointment' })
  @ApiResponse({ status: 200, description: 'List of services with processing time' })
  @Roles(...SALON_TEAM)
  getServicesWithProcessingTime(
    @Param('appointmentId', ParseUUIDPipe) appointmentId: string,
    @CurrentUser() user: { id: string; role: string; tenantId: string },
  ) {
    return this.appointmentServicesService.getServicesWithProcessingTime(appointmentId, user);
  }

  @Post(':id/processing-block')
  @ApiOperation({ summary: 'Create processing time block for a service' })
  @ApiResponse({ status: 201, description: 'Processing block created' })
  @ApiResponse({ status: 400, description: 'Service does not have processing time' })
  @Roles(...SALON_TEAM)
  createProcessingBlock(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() user: { id: string; role: string; tenantId: string },
    @Body('processingDuration') processingDuration?: number,
  ) {
    return this.appointmentServicesService.createProcessingBlocks(id, user, processingDuration);
  }

  @Put('appointment/:appointmentId/reorder')
  @ApiOperation({ summary: 'Reorder services for an appointment' })
  @ApiResponse({ status: 200, description: 'Services reordered successfully' })
  @ApiResponse({ status: 404, description: 'Appointment not found' })
  @ApiResponse({ status: 400, description: 'Invalid reorder request' })
  @Roles(...SALON_TEAM)
  @ApiResponse({ status: 409, description: 'The new layout does not fit the agenda of a professional' })
  reorderServices(
    @Param('appointmentId', ParseUUIDPipe) appointmentId: string,
    @Body() serviceOrders: Array<{ serviceId: string; order: number }>,
    @CurrentUser() user: { id: string; role: string; tenantId: string },
  ) {
    // Through the same checks and writes as a move (and the appointment's
    // time kept on the salon's clock): AppointmentsService.reorderVisitServices.
    return this.appointmentsService.reorderVisitServices(user, appointmentId, serviceOrders);
  }

  @Put(':id/timing')
  @ApiOperation({ summary: 'Update timing for a specific service' })
  @ApiResponse({ status: 200, description: 'Timing updated successfully' })
  @ApiResponse({ status: 404, description: 'Appointment service not found' })
  @ApiResponse({ status: 400, description: 'Invalid timing values' })
  @Roles(...SALON_TEAM)
  updateTiming(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { scheduledStart: string; scheduledEnd: string },
    @CurrentUser() user: { id: string; role: string; tenantId: string },
  ) {
    // Through the same checks as a move (and the appointment's time kept on
    // the salon's clock): AppointmentsService.retimeVisitService.
    return this.appointmentsService.retimeVisitService(
      user,
      id,
      new Date(body.scheduledStart),
      new Date(body.scheduledEnd),
    );
  }

  @Put(':id/mode')
  @ApiOperation({ summary: 'Toggle parallel/serial mode for a service' })
  @ApiResponse({ status: 200, description: 'Mode toggled successfully' })
  @ApiResponse({ status: 404, description: 'Appointment service not found' })
  @Roles(...SALON_TEAM)
  @ApiResponse({ status: 409, description: 'The new layout does not fit the agenda of a professional' })
  toggleMode(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: { isParallel: boolean },
    @CurrentUser() user: { id: string; role: string; tenantId: string },
  ) {
    return this.appointmentsService.setVisitServiceMode(user, id, body?.isParallel);
  }
}
