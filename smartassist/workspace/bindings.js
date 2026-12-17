// Build-time conversion of trusted SmartAssist HTML handlers; never evaluates server data.
document.addEventListener('DOMContentLoaded', () => {
  document.querySelector('[data-bind-click="0"]').addEventListener('click', function(event) { openWizard(); });
  document.querySelector('[data-bind-change="1"]').addEventListener('change', function(event) { loadRepairs(); });
  document.querySelector('[data-bind-click="2"]').addEventListener('click', function(event) { resetFilters(); });
  document.querySelector('[data-bind-click="3"]').addEventListener('click', function(event) { closeModal('wizardModal'); });
  document.querySelector('[data-bind-submit="4"]').addEventListener('submit', function(event) { submitWizard(event); });
  document.querySelector('[data-bind-click="5"]').addEventListener('click', function(event) { setCustomerType('Privato'); });
  document.querySelector('[data-bind-click="6"]').addEventListener('click', function(event) { setCustomerType('Azienda'); });
  document.querySelector('[data-bind-input="7"]').addEventListener('input', function(event) { onNameInput(); });
  document.querySelector('[data-bind-input="8"]').addEventListener('input', function(event) { onMobileInput(); });
  document.querySelector('[data-bind-click="9"]').addEventListener('click', function(event) { toggleWizardHistory(); });
  document.querySelector('.device-category-group').addEventListener('click', event => {
    const category = event.target.closest('[data-device-category]')?.dataset.deviceCategory;
    if (category) setDeviceCategory(category);
  });
  bindBrandPicker('wz');
  bindBrandPicker('ed');
  document.getElementById('wzUnlink').addEventListener('click', unlinkWarranty);
  document.getElementById('wzWarranty').addEventListener('change', event => {
    if (event.target.value === 'none') unlinkWarranty();
  });
  document.getElementById('wzHistoryList').addEventListener('click', warrantyFromHistory);
  document.getElementById('custHistoryContent').addEventListener('click', warrantyFromHistory);
  document.querySelector('[data-bind-click="14"]').addEventListener('click', function(event) { setPinChip('Senza PIN / Libero'); });
  document.querySelector('[data-bind-click="15"]').addEventListener('click', function(event) { setPinChip('0000'); });
  document.querySelector('[data-bind-click="16"]').addEventListener('click', function(event) { setPinChip('1234'); });
  document.querySelector('[data-bind-click="17"]').addEventListener('click', function(event) { setPinChip('Password Windows'); });
  document.querySelector('[data-bind-click="18"]').addEventListener('click', function(event) { setPinChip('Segno sblocco a L'); });
  document.querySelector('[data-bind-click="19"]').addEventListener('click', function(event) { closeModal('wizardModal'); });
  document.querySelector('[data-bind-click="20"]').addEventListener('click', function(event) { closeModal('editModal'); });
  document.querySelector('[data-bind-submit="21"]').addEventListener('submit', function(event) { submitEdit(event); });
  document.getElementById('edState').addEventListener('change', updatePickupEditor);
  document.getElementById('edSaveNotice').addEventListener('click', event => {
    if (document.getElementById('editForm').reportValidity()) submitEdit(event, true);
  });
  document.getElementById('pickupLater').addEventListener('click', dismissPickupPrompt);
  document.querySelector('[data-bind-input="22"]').addEventListener('input', function(event) { recalcDue(); });
  document.querySelector('[data-bind-input="23"]').addEventListener('input', function(event) { recalcDue(); });
  document.querySelector('[data-bind-click="24"]').addEventListener('click', function(event) { deleteCurrentRepair(); });
  document.querySelector('[data-bind-click="25"]').addEventListener('click', function(event) { closeModal('editModal'); });
  document.querySelector('[data-bind-click="26"]').addEventListener('click', function(event) { closeModal('doubleReceiptModal'); });
  document.querySelector('[data-bind-click="27"]').addEventListener('click', function(event) { closeModal('doubleReceiptModal'); });
  document.querySelector('[data-bind-click="28"]').addEventListener('click', () => window.SmartAssistPrint.printPreview());
  document.querySelector('[data-bind-click="29"]').addEventListener('click', function(event) { closeModal('custHistoryModal'); });
  document.querySelector('[data-bind-click="30"]').addEventListener('click', function(event) { closeModal('custHistoryModal'); });
  document.querySelector('[data-bind-click="31"]').addEventListener('click', function(event) { closeModal('waModal'); });
  document.querySelector('[data-bind-click="32"]').addEventListener('click', function(event) { closeModal('waModal'); });
  document.querySelector('[data-bind-click="33"]').addEventListener('click', function(event) { sendWhatsApp(); });
  document.getElementById('waConfirm').addEventListener('click', confirmPickupNotice);
  for (const id of ['waPhone', 'waMsg']) document.getElementById(id).addEventListener('input', resetWhatsAppConfirmation);
  window.chrome?.webview?.addEventListener('message', event => {
    if (event.data?.type === 'whatsapp-launch-failed' && document.getElementById('waModal').classList.contains('active')) {
      whatsAppLaunchFailed();
    }
  });
  document.querySelector('[data-bind-click="34"]').addEventListener('click', function(event) { closeModal('shopModal'); });
  document.querySelector('[data-bind-submit="35"]').addEventListener('submit', function(event) { saveShop(event); });
  document.querySelector('[data-bind-click="36"]').addEventListener('click', function(event) { closeModal('shopModal'); });
});
