import { Body, Controller, Get, HttpCode, HttpStatus, NotFoundException, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles, SALON_TEAM } from '../auth/decorators/roles.decorator';
import { NotDuringSupport } from '../common/decorators/not-during-support.decorator';
import { HELP_CATEGORIES } from './help-article';
import { HELP_ARTICLES, helpArticle } from './help-articles';
import { searchHelp } from './help-search';
import { helpForPage } from './help-for-page';
import { SupportAssistantService } from './support-assistant.service';
import { SupportCaseDto, SupportChatDto, parsePageContext } from './help.dto';
import { clientText as t } from '../translations/client-texts';

interface AuthedRequest {
  user: { id: string; tenantId: string; role: string; email?: string | null };
}

/** An article in a list: everything but its body. */
function listed(a: (typeof HELP_ARTICLES)[number]) {
  return {
    slug: a.slug,
    category: a.category,
    title: a.title,
    summary: a.summary,
    plans: a.plans ?? null,
    audience: a.audience ?? null,
  };
}

/**
 * Ayuda: the help articles, their search, and the support assistant that
 * answers from them. Every member of the salon team, in every plan.
 */
@ApiTags('help')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(...SALON_TEAM)
@Controller('help')
export class HelpController {
  constructor(private readonly support: SupportAssistantService) {}

  @Get('articles')
  @ApiOperation({ summary: 'Help categories and articles (without their bodies)' })
  list() {
    return { categories: HELP_CATEGORIES, articles: HELP_ARTICLES.map(listed) };
  }

  @Get('articles/:slug')
  @ApiOperation({ summary: 'One help article, with its body' })
  article(@Param('slug') slug: string) {
    const a = helpArticle(slug);
    if (!a) throw new NotFoundException(t('help.error.articleNotFound'));
    const related = HELP_ARTICLES.filter((o) => o.category === a.category && o.slug !== a.slug).slice(0, 4).map(listed);
    return { ...listed(a), keywords: a.keywords, body: a.body, related };
  }

  @Get('search')
  @ApiOperation({ summary: 'Search the help articles' })
  search(@Query('q') q?: string) {
    const query = typeof q === 'string' ? q.slice(0, 200) : '';
    return { results: searchHelp(HELP_ARTICLES, query, { limit: 8 }).map((h) => listed(h.article)) };
  }

  /** The articles for the screen the person is on (the «?» panel), best first. */
  @Get('for-page')
  @ApiOperation({ summary: 'Help articles for a panel screen' })
  forPage(@Req() req: AuthedRequest, @Query('path') path?: string) {
    const p = typeof path === 'string' ? path.slice(0, 200) : '';
    const { articles, matched } = helpForPage(HELP_ARTICLES, p, { role: req.user.role });
    return { matched, articles: articles.map(listed) };
  }

  /** A question for the support assistant; the panel sends the conversation so far. */
  @Post('assistant')
  @HttpCode(HttpStatus.OK)
  @NotDuringSupport()
  @Throttle({ default: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Ask the support assistant' })
  ask(@Req() req: AuthedRequest, @Body() body: SupportChatDto) {
    return this.support.ask(req.user, body.messages, parsePageContext(body.pageContext));
  }

  /** The case the assistant prepared, sent by the person to the KiraRoom team. */
  @Post('cases')
  @HttpCode(HttpStatus.ACCEPTED)
  @NotDuringSupport()
  @Throttle({ default: { ttl: 3_600_000, limit: 5 } })
  @ApiOperation({ summary: 'Send a support case to the KiraRoom team' })
  async sendCase(@Req() req: AuthedRequest, @Body() body: SupportCaseDto) {
    const id = await this.support.sendCase(req.user, body);
    return { ok: true, id };
  }
}
