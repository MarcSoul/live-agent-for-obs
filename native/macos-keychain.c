#include <Security/Security.h>
#include <stdio.h>
#include <string.h>

static const char service[] = "com.marcsoul.live-agent.chatgpt";
static const char account[] = "default";

int main(int argc, char **argv)
{
	if (argc != 2)
		return 1;

	const char *operation = argv[1];
	if (strcmp(operation, "read") == 0) {
		UInt32 size = 0;
		void *data = NULL;
		OSStatus status = SecKeychainFindGenericPassword(NULL, sizeof(service) - 1, service,
			sizeof(account) - 1, account, &size, &data, NULL);
		if (status == errSecItemNotFound)
			return 2;
		if (status != errSecSuccess)
			return 1;
		size_t written = fwrite(data, 1, size, stdout);
		SecKeychainItemFreeContent(NULL, data);
		return written != size || fflush(stdout) != 0;
	}

	int writing = strcmp(operation, "write") == 0;
	if (!writing && strcmp(operation, "delete") != 0)
		return 1;

	unsigned char data[65536];
	size_t size = 0;
	if (writing) {
		size = fread(data, 1, sizeof(data), stdin);
		if (!size || ferror(stdin) || !feof(stdin))
			return 1;
	}

	SecKeychainItemRef item = NULL;
	OSStatus status = SecKeychainFindGenericPassword(NULL, sizeof(service) - 1, service,
		sizeof(account) - 1, account, NULL, NULL, &item);
	if (status == errSecSuccess) {
		status = writing ? SecKeychainItemModifyAttributesAndData(item, NULL, (UInt32)size, data)
				 : SecKeychainItemDelete(item);
		CFRelease(item);
	} else if (status == errSecItemNotFound) {
		status = writing ? SecKeychainAddGenericPassword(NULL, sizeof(service) - 1, service,
			sizeof(account) - 1, account, (UInt32)size, data, NULL) : errSecSuccess;
	}
	return status != errSecSuccess;
}
