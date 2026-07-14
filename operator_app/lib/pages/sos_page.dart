import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../models/sos_alert.dart';
import '../services/sos_flow_service.dart';
import '../stores/auth_store.dart';

class SosPage extends ConsumerStatefulWidget {
  const SosPage({super.key});

  @override
  ConsumerState<SosPage> createState() => _SosPageState();
}

class _SosPageState extends ConsumerState<SosPage> {
  Timer? _elapsedTimer;

  @override
  void initState() {
    super.initState();
    _elapsedTimer = Timer.periodic(const Duration(seconds: 30), (_) {
      if (mounted) setState(() {});
    });
  }

  @override
  void dispose() {
    _elapsedTimer?.cancel();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final auth = ref.watch(authProvider);
    return StreamBuilder<SosFlowState>(
      stream: SosFlowService.instance.stream,
      initialData: SosFlowService.instance.state,
      builder: (context, snapshot) {
        final state = snapshot.data;
        if (state == null) {
          return const Scaffold(
            body: Center(child: CircularProgressIndicator()),
          );
        }
        final ativosCount = state.alerts.where((a) => a.isActive).length;
        return Scaffold(
          appBar: AppBar(
            title: const Text('Alertas SOS'),
            actions: [
              if (ativosCount > 0)
                Padding(
                  padding: const EdgeInsets.only(right: 8),
                  child: Chip(
                    label: Text(
                      '$ativosCount ativos',
                      style: const TextStyle(
                        color: Colors.white,
                        fontSize: 12,
                        fontWeight: FontWeight.bold,
                      ),
                    ),
                    backgroundColor: Colors.red,
                    side: BorderSide.none,
                    padding: EdgeInsets.zero,
                    visualDensity: VisualDensity.compact,
                  ),
                ),
              IconButton(
                icon: const Icon(Icons.refresh),
                onPressed: () => SosFlowService.instance.loadAlerts(),
              ),
            ],
          ),
          body: state.isLoading
              ? const Center(child: CircularProgressIndicator())
              : state.alerts.isEmpty
              ? const Center(
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.center,
                    children: [
                      Icon(Icons.check_circle, size: 64, color: Colors.green),
                      SizedBox(height: 16),
                      Text(
                        'Nenhum alerta SOS ativo',
                        style: TextStyle(fontSize: 18),
                      ),
                    ],
                  ),
                )
              : RefreshIndicator(
                  onRefresh: () => SosFlowService.instance.loadAlerts(),
                  child: ListView.builder(
                    padding: const EdgeInsets.all(16),
                    itemCount: state.alerts.length,
                    itemBuilder: (ctx, i) => _SosCard(
                      alert: state.alerts[i],
                      isMaster: auth.isMaster,
                      currentUserId: auth.userId,
                      dwellText: SosFlowService.instance.dwellText(
                        state.alerts[i],
                      ),
                      distanceText: SosFlowService.instance.distanceText(
                        state.alerts[i],
                      ),
                      onIniciar: () => _handleIniciar(state.alerts[i]),
                      onReport: () => _submitReport(state.alerts[i]),
                      onCancel: () => _confirmCancel(state.alerts[i]),
                      onNavigate: () => SosFlowService.instance.openNavigation(
                        state.alerts[i],
                      ),
                    ),
                  ),
                ),
        );
      },
    );
  }

  Future<void> _handleIniciar(SosAlert alert) async {
    final success = await SosFlowService.instance.iniciarSos(alert);
    if (!success && mounted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Outro operador já iniciou este SOS.')),
      );
    }
  }

  Future<void> _submitReport(SosAlert alert) async {
    final controller = TextEditingController();
    bool isSaving = false;

    final report = await showDialog<String>(
      context: context,
      barrierDismissible: false,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setDialogState) => AlertDialog(
          insetPadding: const EdgeInsets.symmetric(
            horizontal: 16,
            vertical: 24,
          ),
          actionsOverflowDirection: VerticalDirection.down,
          actionsOverflowButtonSpacing: 8,
          title: const Text('Relatório de Ocorrência SOS'),
          content: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  'Descreva o que foi encontrado no local, a situação da assistida, providências tomadas e demais observações relevantes.',
                  style: TextStyle(fontSize: 13, color: Colors.grey[600]),
                ),
                const SizedBox(height: 16),
                TextField(
                  controller: controller,
                  minLines: 6,
                  maxLines: 10,
                  autofocus: true,
                  decoration: const InputDecoration(
                    labelText: 'Relatório da Ocorrência *',
                    hintText:
                        'Ex: Ao chegar no local, a assistida informou que o agressor tentou forçar entrada na residência...',
                    hintMaxLines: 3,
                    border: OutlineInputBorder(),
                    alignLabelWithHint: true,
                  ),
                ),
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: isSaving ? null : () => Navigator.of(ctx).pop(),
              child: const Text('Cancelar'),
            ),
            FilledButton.icon(
              icon: isSaving
                  ? const SizedBox(
                      width: 16,
                      height: 16,
                      child: CircularProgressIndicator(
                        strokeWidth: 2,
                        color: Colors.white,
                      ),
                    )
                  : const Icon(Icons.check_circle, size: 18),
              label: Text(
                isSaving ? 'Encerrando...' : 'Encerrar SOS com Relatório',
              ),
              style: FilledButton.styleFrom(backgroundColor: Colors.green),
              onPressed: isSaving
                  ? null
                  : () {
                      final text = controller.text.trim();
                      if (text.isEmpty) {
                        ScaffoldMessenger.of(ctx).showSnackBar(
                          const SnackBar(
                            content: Text('O relatório não pode estar vazio.'),
                          ),
                        );
                        return;
                      }
                      setDialogState(() => isSaving = true);
                      Navigator.of(ctx).pop(text);
                    },
            ),
          ],
        ),
      ),
    );
    if (report != null && report.isNotEmpty) {
      await SosFlowService.instance.submitReport(alert, report);
    }
  }

  Future<void> _confirmCancel(SosAlert alert) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        insetPadding: const EdgeInsets.symmetric(horizontal: 16, vertical: 24),
        actionsOverflowDirection: VerticalDirection.down,
        actionsOverflowButtonSpacing: 8,
        title: const Text('Cancelar SOS'),
        content: const Text(
          'Tem certeza que deseja CANCELAR este acionamento SOS? Esta ação não pode ser desfeita.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(false),
            child: const Text('Não'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(ctx).pop(true),
            style: FilledButton.styleFrom(backgroundColor: Colors.red),
            child: const Text('Sim, Cancelar SOS'),
          ),
        ],
      ),
    );
    if (confirmed == true) {
      await SosFlowService.instance.cancelSos(alert);
    }
  }
}

// ─────────────────────────────────────────────────────────────────────
// SOS Card — matches web SOSPage.tsx card layout
// ─────────────────────────────────────────────────────────────────────

class _SosCard extends StatelessWidget {
  final SosAlert alert;
  final bool isMaster;
  final String? currentUserId;
  final String? dwellText;
  final String? distanceText;
  final VoidCallback onIniciar;
  final VoidCallback onReport;
  final VoidCallback onCancel;
  final VoidCallback onNavigate;

  const _SosCard({
    required this.alert,
    required this.isMaster,
    this.currentUserId,
    required this.dwellText,
    required this.distanceText,
    required this.onIniciar,
    required this.onReport,
    required this.onCancel,
    required this.onNavigate,
  });

  @override
  Widget build(BuildContext context) {
    final isResponsavel =
        alert.adminResponsavelId == null ||
        alert.adminResponsavelId == currentUserId;
    final statusLabel = switch (alert.status) {
      SosStatus.ativo => 'Ativo',
      SosStatus.confirmado => 'Confirmado',
      SosStatus.emDeslocamento => 'Em Deslocamento',
      SosStatus.noLocal => 'No Local',
      SosStatus.finalizado => 'Finalizado',
      SosStatus.cancelado => 'Cancelado',
    };

    final statusColor = switch (alert.status) {
      SosStatus.ativo => Colors.red,
      SosStatus.confirmado => Colors.orange,
      SosStatus.emDeslocamento => Colors.blue,
      SosStatus.noLocal => Colors.teal,
      SosStatus.finalizado => Colors.green,
      SosStatus.cancelado => Colors.grey,
    };

    final statusIcon = switch (alert.status) {
      SosStatus.ativo => Icons.warning_amber_rounded,
      SosStatus.confirmado => Icons.access_time,
      SosStatus.emDeslocamento => Icons.navigation,
      SosStatus.noLocal => Icons.location_on,
      SosStatus.finalizado => Icons.check_circle,
      SosStatus.cancelado => Icons.cancel,
    };

    final isActive = alert.isActive;
    final borderColor = isActive
        ? Colors.red
        : alert.status == SosStatus.finalizado
        ? Colors.green
        : Colors.orange;

    return Card(
      margin: const EdgeInsets.only(bottom: 12),
      shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(12)),
      clipBehavior: Clip.antiAlias,
      child: Container(
        decoration: BoxDecoration(
          border: Border(left: BorderSide(color: borderColor, width: 4)),
        ),
        child: Padding(
          padding: const EdgeInsets.all(16),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              // ── Header: status badge + name ──
              Row(
                children: [
                  Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 8,
                      vertical: 4,
                    ),
                    decoration: BoxDecoration(
                      color: statusColor,
                      borderRadius: BorderRadius.circular(4),
                    ),
                    child: Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(statusIcon, size: 12, color: Colors.white),
                        const SizedBox(width: 4),
                        Text(
                          statusLabel,
                          style: const TextStyle(
                            color: Colors.white,
                            fontWeight: FontWeight.bold,
                            fontSize: 11,
                          ),
                        ),
                      ],
                    ),
                  ),
                  const SizedBox(width: 10),
                  Expanded(
                    child: Text(
                      alert.assistidaNome ?? 'Assistida',
                      style: const TextStyle(
                        fontWeight: FontWeight.bold,
                        fontSize: 16,
                      ),
                    ),
                  ),
                ],
              ),

              const SizedBox(height: 8),

              // ── Elapsed time + phone + fora de residência ──
              Wrap(
                spacing: 8,
                runSpacing: 6,
                crossAxisAlignment: WrapCrossAlignment.center,
                children: [
                  Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Icon(
                        Icons.access_time,
                        size: 12,
                        color: Colors.grey[500],
                      ),
                      const SizedBox(width: 4),
                      Text(
                        '${_tempoDecorrido(alert.createdAt)} atrás',
                        style: TextStyle(fontSize: 12, color: Colors.grey[600]),
                      ),
                    ],
                  ),
                  if (alert.foraResidencia)
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 6,
                        vertical: 2,
                      ),
                      decoration: BoxDecoration(
                        color: Colors.orange.withValues(alpha: 0.15),
                        borderRadius: BorderRadius.circular(4),
                      ),
                      child: const Text(
                        'Fora da residência',
                        style: TextStyle(
                          color: Colors.orange,
                          fontSize: 10,
                          fontWeight: FontWeight.w600,
                        ),
                      ),
                    ),
                  if (alert.assistidaTelefone != null &&
                      alert.assistidaTelefone!.isNotEmpty)
                    Text(
                      '\u{1F4DE} ${alert.assistidaTelefone}',
                      style: TextStyle(fontSize: 12, color: Colors.grey[600]),
                    ),
                ],
              ),

              // ── Admin responsável ──
              if (alert.adminResponsavelId != null) ...[
                const SizedBox(height: 4),
                Row(
                  children: [
                    Icon(Icons.person, size: 12, color: Colors.grey[500]),
                    const SizedBox(width: 4),
                    Text(
                      'Atendido por: ',
                      style: TextStyle(fontSize: 12, color: Colors.grey[600]),
                    ),
                    Expanded(
                      child: Text(
                        alert.adminResponsavelNome ?? alert.adminResponsavelId!,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          fontSize: 12,
                          fontWeight: FontWeight.bold,
                        ),
                      ),
                    ),
                  ],
                ),
              ],

              // ── Distance / dwell metrics ──
              if (distanceText != null)
                Padding(
                  padding: const EdgeInsets.only(top: 4),
                  child: Text(
                    distanceText!,
                    style: const TextStyle(
                      color: Colors.blueGrey,
                      fontSize: 12,
                      fontWeight: FontWeight.bold,
                    ),
                  ),
                ),
              if (dwellText != null)
                Padding(
                  padding: const EdgeInsets.only(top: 4),
                  child: Text(
                    dwellText!,
                    style: const TextStyle(color: Colors.teal, fontSize: 12),
                  ),
                ),

              // ── Timeline ──
              if (alert.confirmadoEm != null ||
                  alert.emDeslocamentoEm != null ||
                  alert.chegouLocalEm != null ||
                  alert.finalizadoEm != null) ...[
                const SizedBox(height: 8),
                const Divider(height: 1),
                const SizedBox(height: 8),
                Wrap(
                  spacing: 6,
                  runSpacing: 4,
                  children: [
                    _timelineChip('\u{1F4E9} SOS', alert.createdAt),
                    if (alert.confirmadoEm != null)
                      _timelineChip('\u{2705} Recebido', alert.confirmadoEm!),
                    if (alert.emDeslocamentoEm != null)
                      _timelineChip(
                        '\u{1F694} Deslocando',
                        alert.emDeslocamentoEm!,
                      ),
                    if (alert.chegouLocalEm != null)
                      _timelineChip('\u{1F4CD} No Local', alert.chegouLocalEm!),
                    if (alert.finalizadoEm != null)
                      _timelineChip(
                        '\u{2714}\u{FE0F} Encerrado',
                        alert.finalizadoEm!,
                      ),
                  ],
                ),
              ],

              // ── Report (if finalized) ──
              if (alert.relatorio != null && alert.relatorio!.isNotEmpty) ...[
                const SizedBox(height: 8),
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(10),
                  decoration: BoxDecoration(
                    color: Theme.of(
                      context,
                    ).colorScheme.surfaceContainerHighest,
                    borderRadius: BorderRadius.circular(8),
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        children: [
                          Icon(
                            Icons.description,
                            size: 14,
                            color: Colors.grey[600],
                          ),
                          const SizedBox(width: 4),
                          Text(
                            'Relatório',
                            style: TextStyle(
                              fontWeight: FontWeight.w600,
                              fontSize: 12,
                              color: Colors.grey[700],
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 4),
                      Text(
                        alert.relatorio!,
                        style: TextStyle(fontSize: 12, color: Colors.grey[600]),
                      ),
                    ],
                  ),
                ),
              ],

              const SizedBox(height: 12),

              // ── Action buttons ──
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  // ativo → "Iniciar" (claim + em_deslocamento + Google Maps)
                  if (alert.status == SosStatus.ativo)
                    FilledButton.icon(
                      icon: const Icon(Icons.play_arrow, size: 16),
                      label: const Text('Iniciar'),
                      style: FilledButton.styleFrom(
                        backgroundColor: Colors.green,
                      ),
                      onPressed: onIniciar,
                    ),

                  // em_deslocamento / confirmado → re-open Google Maps
                  if (alert.status == SosStatus.emDeslocamento ||
                      alert.status == SosStatus.confirmado)
                    OutlinedButton.icon(
                      icon: const Icon(Icons.navigation, size: 16),
                      label: const Text('Navegar'),
                      onPressed: onNavigate,
                    ),

                  // no_local → "Relatório & Encerrar" (apenas responsavel)
                  if (alert.status == SosStatus.noLocal && isResponsavel)
                    FilledButton.icon(
                      icon: const Icon(Icons.description, size: 16),
                      label: const Text('Relatório & Encerrar'),
                      style: FilledButton.styleFrom(
                        backgroundColor: Colors.green,
                      ),
                      onPressed: onReport,
                    ),

                  // Master: Encerrar Direto (skip steps)
                  if (isMaster && isActive && alert.status != SosStatus.noLocal)
                    FilledButton.icon(
                      icon: const Icon(Icons.check_circle, size: 16),
                      label: const Text('Encerrar Direto'),
                      style: FilledButton.styleFrom(
                        backgroundColor: Colors.green,
                      ),
                      onPressed: onReport,
                    ),

                  // Master: Cancel SOS
                  if (isMaster && isActive)
                    TextButton.icon(
                      icon: Icon(
                        Icons.cancel,
                        size: 16,
                        color: Colors.grey[500],
                      ),
                      label: Text(
                        'Cancelar',
                        style: TextStyle(color: Colors.grey[500]),
                      ),
                      onPressed: onCancel,
                    ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _timelineChip(String label, DateTime dt) {
    final local = dt.toLocal();
    final time =
        '${local.hour.toString().padLeft(2, '0')}:${local.minute.toString().padLeft(2, '0')}';
    return Text(
      '$label: $time',
      style: TextStyle(fontSize: 11, color: Colors.grey[500]),
    );
  }

  static String _tempoDecorrido(DateTime created) {
    final diff = DateTime.now().difference(created);
    final min = diff.inMinutes;
    if (min < 60) return '${min}min';
    return '${min ~/ 60}h ${min % 60}min';
  }
}
