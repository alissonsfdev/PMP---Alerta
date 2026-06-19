import os

code = r'''import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../models/sos_alert.dart';
import '../services/sos_flow_service.dart';

class SosPage extends ConsumerStatefulWidget {
  const SosPage({super.key});

  @override
  ConsumerState<SosPage> createState() => _SosPageState();
}

class _SosPageState extends ConsumerState<SosPage> {
  @override
  Widget build(BuildContext context) {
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
        return Scaffold(
          appBar: AppBar(
            title: const Text('Alertas SOS'),
            actions: [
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
                          onReceive: SosFlowService.instance.receiveSos,
                          onArrive: SosFlowService.instance.markArrivedManually,
                          onSubmitReport: _submitReport,
                          dwellText: SosFlowService.instance.dwellText(state.alerts[i]),
                          distanceText: SosFlowService.instance.distanceText(state.alerts[i]),
                        ),
                      ),
                    ),
        );
      },
    );
  }

  Future<void> _submitReport(SosAlert alert) async {
    final controller = TextEditingController();
    final report = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Relatório SOS'),
        content: TextField(
          controller: controller,
          minLines: 4,
          maxLines: 8,
          decoration: const InputDecoration(
            labelText: 'Relatório',
            border: OutlineInputBorder(),
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(ctx).pop(),
            child: const Text('Cancelar'),
          ),
          FilledButton(
            onPressed: () => Navigator.of(ctx).pop(controller.text.trim()),
            child: const Text('Salvar'),
          ),
        ],
      ),
    );
    if (report != null && report.isNotEmpty) {
      await SosFlowService.instance.submitReport(alert, report);
    }
  }
}

class _SosCard extends StatelessWidget {
  final SosAlert alert;
  final Future<void> Function(SosAlert) onReceive;
  final Future<void> Function(SosAlert) onArrive;
  final Future<void> Function(SosAlert) onSubmitReport;
  final String? dwellText;
  final String? distanceText;

  const _SosCard({
    required this.alert,
    required this.onReceive,
    required this.onArrive,
    required this.onSubmitReport,
    required this.dwellText,
    required this.distanceText,
  });

  @override
  Widget build(BuildContext context) {
    final statusLabel = switch (alert.status) {
      SosStatus.ativo => 'ATIVO',
      SosStatus.confirmado => 'CONFIRMADO',
      SosStatus.emDeslocamento => 'EM DESLOCAMENTO',
      SosStatus.noLocal => 'NO LOCAL',
      SosStatus.finalizado => 'FINALIZADO',
      SosStatus.cancelado => 'CANCELADO',
    };

    final statusColor = switch (alert.status) {
      SosStatus.ativo => Colors.red,
      SosStatus.confirmado => Colors.orange,
      SosStatus.emDeslocamento => Colors.blue,
      SosStatus.noLocal => Colors.teal,
      _ => Colors.grey,
    };

    return Card(
      margin: const EdgeInsets.only(bottom: 12),
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                Container(
                  padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
                  decoration: BoxDecoration(
                    color: statusColor,
                    borderRadius: BorderRadius.circular(4),
                  ),
                  child: Text(
                    statusLabel,
                    style: const TextStyle(
                      color: Colors.white,
                      fontWeight: FontWeight.bold,
                      fontSize: 11,
                    ),
                  ),
                ),
                const SizedBox(width: 8),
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
            if (alert.adminResponsavelId != null)
              Text(
                'Viatura responsável: ${alert.adminResponsavelNome ?? alert.adminResponsavelId}',
                style: Theme.of(context).textTheme.bodySmall,
              ),
            if (alert.adminResponsavelId != null) const SizedBox(height: 4),
            Text(
              'Criado: ${_formatTime(alert.createdAt)}',
              style: Theme.of(context).textTheme.bodySmall,
            ),
            if (alert.foraResidencia)
              const Padding(
                padding: EdgeInsets.only(top: 4),
                child: Text(
                  '⚠ Fora da residência',
                  style: TextStyle(color: Colors.orange, fontSize: 12),
                ),
              ),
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
            const SizedBox(height: 12),
            Row(
              children: [
                if (alert.status == SosStatus.ativo)
                  Expanded(
                    child: FilledButton(
                      onPressed: () => onReceive(alert),
                      child: const Text('Receber SOS'),
                    ),
                  ),
                if (alert.status == SosStatus.confirmado || alert.status == SosStatus.emDeslocamento) ...[
                  if (alert.status == SosStatus.ativo) const SizedBox(width: 8),
                  Expanded(
                    child: FilledButton(
                      onPressed: () => onArrive(alert),
                      style: FilledButton.styleFrom(backgroundColor: Colors.teal),
                      child: const Text('Estou no local'),
                    ),
                  ),
                ],
                if (alert.status == SosStatus.noLocal && alert.adminResponsavelId != null)
                  Expanded(
                    child: FilledButton(
                      onPressed: () => onSubmitReport(alert),
                      style: FilledButton.styleFrom(backgroundColor: Colors.green),
                      child: const Text('Relatório'),
                    ),
                  ),
                if (alert.status != SosStatus.finalizado && alert.status != SosStatus.cancelado) ...[
                  const SizedBox(width: 8),
                  OutlinedButton(
                    onPressed: () => SosFlowService.instance.openNavigation(alert),
                    child: const Icon(Icons.navigation),
                  ),
                ],
              ],
            ),
          ],
        ),
      ),
    );
  }

  String _formatTime(DateTime dt) {
    final local = dt.toLocal();
    return '${local.day.toString().padLeft(2, '0')}/${local.month.toString().padLeft(2, '0')} ${local.hour.toString().padLeft(2, '0')}:${local.minute.toString().padLeft(2, '0')}';
  }
}
'''

file_path = r"e:\PMP - Alerta.git - Copia\operator_app\lib\pages\sos_page.dart"
with open(file_path, 'w', encoding='utf-8') as f:
    f.write(code)
print("done")
